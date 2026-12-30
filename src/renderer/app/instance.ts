import { copyableHtml, countWords, exportDocument, extractOutline, toggleTask } from '../preview'
import { Controller } from './controller'
import { store } from './store'

export const app = new Controller(window.api, store, { copyableHtml, countWords, exportDocument, extractOutline, toggleTask })
