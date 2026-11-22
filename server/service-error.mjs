export class ServiceError extends Error {
  constructor(status, message, retryAfter) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

export function providerRetryAfter(header, now = Date.now()) {
  const time = header && (/^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header))
  return Number.isFinite(time) && time > now && time <= 8640000000000000 ? new Date(time).toISOString() : undefined
}
