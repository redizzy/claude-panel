// Forwards a Claude Code hook event to the dashboard widget.
// Usage (in settings.json hooks): node D:/proj/p/hooks/forward.js <EventName>
// Must never fail or block Claude Code: swallow all errors, exit 0 fast.
const event = process.argv[2] || 'Unknown';
let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', async () => {
  try {
    const data = raw ? JSON.parse(raw) : {};
    await fetch('http://127.0.0.1:45777/event', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event, data }),
      signal: AbortSignal.timeout(800),
    });
  } catch { /* widget not running — fine */ }
  process.exit(0);
});
