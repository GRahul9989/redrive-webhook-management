const mode = process.argv[2];
if (!['ok', 'fail', 'slow'].includes(mode)) {
  console.error('Usage: npm run receiver:mode -- ok|fail|slow');
  process.exitCode = 1;
} else {
  const response = await fetch('http://127.0.0.1:4100/mode', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!response.ok) {
    console.error(`Receiver returned ${response.status}: ${await response.text()}`);
    process.exitCode = 1;
  } else {
    console.log(`Receiver mode set to ${mode}.`);
  }
}
