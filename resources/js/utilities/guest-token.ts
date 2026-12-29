/**
 * The secret of a booking, drawn by the device before it books: the server knows a request sent again by it, and
 * later the device that booked. `crypto.randomUUID()` is shorter, and missing without HTTPS.
 */
export function drawGuestToken(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
