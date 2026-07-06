// Claude Code statusline: prints the status text AND forwards the
// session payload (model / cost / transcript path) to the dashboard widget.
let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', async () => {
  let data = {};
  try { data = JSON.parse(raw); } catch { /* keep empty */ }

  const model = data.model?.display_name || data.model?.id || '?';
  const cost = data.cost?.total_cost_usd;
  const dir = data.workspace?.current_dir || data.cwd || '';
  const base = dir ? dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '';
  const parts = [`◆ ${model}`];
  if (base) parts.push(base);
  if (cost != null) parts.push(`$${cost.toFixed(2)}`);
  process.stdout.write(parts.join('  ·  '));

  try {
    await fetch('http://127.0.0.1:45777/event', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'Status', data }),
      signal: AbortSignal.timeout(800),
    });
  } catch { /* widget not running — fine */ }
  process.exit(0);
});
