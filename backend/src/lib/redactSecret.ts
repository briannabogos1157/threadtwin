/** Drop a live key if an error message echoes it (a header value or a query string). */
export function redactSecret(message: string, secret: string | undefined): string {
  if (!secret || !message.includes(secret)) return message;
  return message.split(secret).join('[redacted]');
}
