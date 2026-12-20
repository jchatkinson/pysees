/// <reference types="node" />
// A minimal WebSocket server side (RFC 6455) over node:http's `upgrade`: text and binary messages, fragmentation, ping/pong, close.
// Enough for the companion's two sockets without a dependency. No extensions (permessage-deflate is declined by not answering it).
import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
/** Largest message accepted from a client (a compiled model can be tens of MB). */
export const MAX_MESSAGE = 512 * 2 ** 20

export interface WebSocketLike {
  send(data: string | Uint8Array): void
  close(code?: number, reason?: string): void
  onmessage: ((data: string | Buffer) => void) | null
  onclose: ((code: number) => void) | null
  readonly open: boolean
}

/** Completes the handshake on an `upgrade` request and returns the socket, or null (after answering 400) when it isn't one. */
export function acceptWebSocket(req: IncomingMessage, socket: Duplex): WebSocketLike | null {
  const key = req.headers['sec-websocket-key']
  if (req.headers.upgrade?.toLowerCase() !== 'websocket' || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    return null
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  return new ServerSocket(socket)
}

/** Refuses an upgrade with an HTTP status. */
export function refuseUpgrade(socket: Duplex, status: number, text: string) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
}

class ServerSocket implements WebSocketLike {
  onmessage: ((data: string | Buffer) => void) | null = null
  onclose: ((code: number) => void) | null = null
  open = true
  private buffer: Buffer = Buffer.alloc(0)
  private fragments: Buffer[] = []
  private fragmentOp = 0
  private closeCode = 1006

  private socket: Duplex

  constructor(socket: Duplex) {
    this.socket = socket
    socket.on('data', (chunk: Buffer) => { this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk; this.parse() })
    socket.on('close', () => this.finish())
    socket.on('error', () => this.finish())
  }

  send(data: string | Uint8Array) {
    if (!this.open) return
    const payload = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    this.frame(typeof data === 'string' ? 1 : 2, payload)
  }

  close(code = 1000, reason = '') {
    if (!this.open) return
    const body = Buffer.alloc(2 + Buffer.byteLength(reason)); body.writeUInt16BE(code, 0); body.write(reason, 2)
    this.frame(8, body)
    this.closeCode = code
    this.open = false
    this.socket.end()
  }

  private frame(op: number, payload: Buffer) {
    const n = payload.length
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
    if (n >= 126 && n < 65536) { head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(n, 2) }
    if (n >= 65536) { head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2) }
    this.socket.write(head)
    this.socket.write(payload)
  }

  private parse() {
    for (;;) {
      const b = this.buffer
      if (b.length < 2) return
      const fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0
      let len = b[1] & 0x7f, at = 2
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); at = 4 }
      else if (len === 127) { if (b.length < 10) return; const big = b.readBigUInt64BE(2); if (big > BigInt(MAX_MESSAGE)) return this.fail(1009); len = Number(big); at = 10 }
      if (!masked) return this.fail(1002) // clients must mask
      if (len > MAX_MESSAGE) return this.fail(1009)
      if (b.length < at + 4 + len) return
      const mask = b.subarray(at, at + 4)
      const payload = Buffer.from(b.subarray(at + 4, at + 4 + len))
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3]
      this.buffer = b.subarray(at + 4 + len)
      if (op === 8) { this.closeCode = len >= 2 ? payload.readUInt16BE(0) : 1005; if (this.open) this.close(this.closeCode); return }
      if (op === 9) { this.frame(10, payload); continue }
      if (op === 10) continue
      if (op === 0 || op === 1 || op === 2) {
        if (op !== 0) { this.fragmentOp = op; this.fragments = [] }
        this.fragments.push(payload)
        if (this.fragments.reduce((a, f) => a + f.length, 0) > MAX_MESSAGE) return this.fail(1009)
        if (fin) {
          const whole = this.fragments.length === 1 ? this.fragments[0] : Buffer.concat(this.fragments)
          this.fragments = []
          this.onmessage?.(this.fragmentOp === 1 ? whole.toString('utf8') : whole)
        }
        continue
      }
      return this.fail(1002)
    }
  }

  private fail(code: number) { this.close(code); this.socket.destroy() }

  private finish() {
    if (this.onclose === null && !this.open) return
    this.open = false
    const cb = this.onclose
    this.onclose = null
    cb?.(this.closeCode)
  }
}
