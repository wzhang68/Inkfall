// Speech-to-text helper for Inkfall. One process per dictation session.
// argv: <language>. stdin: "stop" finishes, "cancel" or EOF aborts.
// stdout: one JSON object per line, see DictationEvent in src/shared/types.ts.
import AVFoundation
import Foundation
import Speech

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
    FileHandle.standardOutput.write(data + Data([0x0A]))
}

/// `code` names a text of the app, see HelperError in src/main/dictation.ts.
func fail(_ error: String, code: String, detail: String = "") -> Never {
    emit(["type": "error", "error": error, "code": code, "detail": detail])
    exit(1)
}

func fail(_ error: String, message: String) -> Never {
    emit(["type": "error", "error": error, "message": message])
    exit(1)
}

/// Everything runs on the main queue except the audio tap, which only touches `sink`.
final class Session {
    /// Hands audio to whichever request is current; shared between the audio thread and the main queue.
    private final class Sink: @unchecked Sendable {
        private let lock = NSLock()
        private var request: SFSpeechAudioBufferRecognitionRequest?

        func swap(_ new: SFSpeechAudioBufferRecognitionRequest?) -> SFSpeechAudioBufferRecognitionRequest? {
            lock.lock()
            defer { lock.unlock() }
            let old = request
            request = new
            return old
        }

        func append(_ buffer: AVAudioPCMBuffer) {
            lock.lock()
            defer { lock.unlock() }
            request?.append(buffer)
        }
    }

    /// One recognition request. A session chains several because server requests end after about a minute.
    private final class Part {
        /// Utterances the recogniser has closed. On-device results restart from empty after a pause.
        var closed = ""
        var current = ""
        var lastEnd: TimeInterval = 0
        /// The recogniser attached metadata to a result, which it does at the end of an utterance.
        var pauseSeen = false
        var done = false
        var task: SFSpeechRecognitionTask?
        var text: String { join(closed, current) }
    }

    private let recognizer: SFSpeechRecognizer
    private let engine = AVAudioEngine()
    private let sink = Sink()
    private let onDevice: Bool
    private var parts: [Part] = []
    private var stopping = false
    private var failures = 0
    private var rotation: DispatchWorkItem?
    private var lastPartial = ""

    init(_ recognizer: SFSpeechRecognizer) {
        self.recognizer = recognizer
        onDevice = recognizer.supportsOnDeviceRecognition
    }

    func start() {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { fail("failed", code: "noMicrophone") }

        beginPart()
        var lastLevel = Date.distantPast
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [sink] buffer, _ in
            sink.append(buffer)
            let now = Date()
            guard now.timeIntervalSince(lastLevel) > 0.05, let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            lastLevel = now
            var sum: Float = 0
            for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
            let db = 10 * log10(max(sum / Float(buffer.frameLength), 1e-9))
            // -55 dB (quiet room) .. -15 dB (close speech)
            let level = min(1, max(0, (db + 55) / 40))
            DispatchQueue.main.async { emit(["type": "level", "value": Double(level)]) }
        }
        // Unplugging a headset stops the engine; finish with what we have.
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            self?.stop()
        }
        do {
            try engine.start()
        } catch {
            fail("failed", code: "microphone", detail: error.localizedDescription)
        }
        emit(["type": "listening", "onDevice": onDevice])
    }

    private func beginPart() {
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.taskHint = .dictation
        request.requiresOnDeviceRecognition = onDevice

        let part = Part()
        parts.append(part)
        sink.swap(request)?.endAudio()
        part.task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async { self?.handle(part, result, error) }
        }

        rotation?.cancel()
        guard !onDevice else { return }
        let next = DispatchWorkItem { [weak self] in
            guard let self, !self.stopping else { return }
            self.beginPart()
        }
        rotation = next
        DispatchQueue.main.asyncAfter(deadline: .now() + 50, execute: next)
    }

    private func handle(_ part: Part, _ result: SFSpeechRecognitionResult?, _ error: Error?) {
        guard !part.done else { return }
        if let result {
            failures = 0
            let best = result.bestTranscription
            let start = best.segments.first?.timestamp ?? 0
            if startsNewUtterance(current: part.current, next: best.formattedString, nextStart: start,
                                  lastEnd: part.lastEnd, pauseSeen: part.pauseSeen) {
                part.closed = join(part.closed, part.current)
                part.current = ""
                part.pauseSeen = false
            }
            if result.speechRecognitionMetadata != nil { part.pauseSeen = true }
            // A final result can come back empty although partials had text.
            if !best.formattedString.isEmpty { part.current = best.formattedString }
            if let last = best.segments.last { part.lastEnd = last.timestamp + last.duration }
            reportPartial()
            if result.isFinal { finish(part) }
        } else if let error {
            finish(part, error as NSError)
        }
    }

    private func finish(_ part: Part, _ error: NSError? = nil) {
        part.done = true
        if stopping {
            if parts.allSatisfy(\.done) { deliver() }
            return
        }
        guard part === parts.last else { return }
        // The request ended by itself (silence, time limit, network hiccup): carry on with a new one.
        if let error, part.text.isEmpty {
            failures += 1
            let noSpeech = error.domain == "kAFAssistantErrorDomain" && (error.code == 1110 || error.code == 203)
            if !noSpeech, failures >= 3 {
                if fullText.isEmpty { fail("failed", message: error.localizedDescription) }
                stop()
                return
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + (error == nil ? 0 : 0.3)) { [weak self] in
            guard let self, !self.stopping, part === self.parts.last else { return }
            self.beginPart()
        }
    }

    private var fullText: String { parts.reduce("") { join($0, $1.text) } }

    private func reportPartial() {
        let text = fullText
        guard !stopping, text != lastPartial else { return }
        lastPartial = text
        emit(["type": "partial", "text": text])
    }

    func stop() {
        guard !stopping else { return }
        stopping = true
        rotation?.cancel()
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        sink.swap(nil)?.endAudio()
        if parts.allSatisfy(\.done) { deliver() }
        // The last words normally arrive well within this; otherwise use the latest partial.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.deliver() }
    }

    private func deliver() -> Never {
        emit(["type": "final", "text": fullText])
        exit(0)
    }
}

/// After a pause, on-device results may drop everything said before. Partial results often carry no
/// timestamps, so fall back on comparing the texts.
func startsNewUtterance(current: String, next: String, nextStart: TimeInterval, lastEnd: TimeInterval, pauseSeen: Bool) -> Bool {
    guard !current.isEmpty, !next.isEmpty else { return false }
    if lastEnd > 0, nextStart >= lastEnd { return true }
    let shared = current.commonPrefix(with: next, options: .caseInsensitive).count
    if shared >= min(3, current.count) { return false }
    return pauseSeen || (shared == 0 && next.count * 2 < current.count)
}

/// Joins two utterances, with a space only between Latin words.
func join(_ a: String, _ b: String) -> String {
    guard let last = a.last, let first = b.first else { return a + b }
    let latin = { (c: Character) in c.isASCII && !c.isWhitespace }
    return a + (latin(last) && (latin(first)) ? " " : "") + b
}

let language = CommandLine.arguments.dropFirst().first ?? "zh-CN"
var session: Session?

// Reading stdin on its own thread also ends us when the app goes away.
Thread.detachNewThread {
    while let line = readLine() {
        if line == "stop" {
            DispatchQueue.main.async {
                if let session { session.stop() } else {
                    emit(["type": "final", "text": ""])
                    exit(0)
                }
            }
        } else if line == "cancel" {
            exit(0)
        }
    }
    exit(0)
}

SFSpeechRecognizer.requestAuthorization { status in
    DispatchQueue.main.async {
        guard status == .authorized else { fail("speech-denied", code: "denied") }
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)) else {
            fail("unavailable", code: "language")
        }
        guard recognizer.isAvailable else { fail("unavailable", code: "offline") }
        let s = Session(recognizer)
        session = s
        s.start()
    }
}
RunLoop.main.run()
