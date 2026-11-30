import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../src/model'

const bridge: Bridge = {
  invoke: (key, input) => ipcRenderer.invoke(`scope:${key}`, input),
  change(listener) {
    const callback = () => listener()
    ipcRenderer.on('scope:changed', callback)
    return () => ipcRenderer.off('scope:changed', callback)
  },
  viewer(listener) {
    const callback: Parameters<typeof ipcRenderer.on>[1] = (_event, state) => listener(state)
    ipcRenderer.on('scope:viewer', callback)
    return () => ipcRenderer.off('scope:viewer', callback)
  },
}
contextBridge.exposeInMainWorld('scope', bridge)
