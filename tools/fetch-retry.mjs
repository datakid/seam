const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

export async function fetchRetry(url, attempts = 5, pause = 1000) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok || !RETRY_STATUS.has(response.status) || attempt === attempts) return response;
      last = new Error(`${url}: HTTP ${response.status}`);
    } catch (error) {
      last = error;
    }
    if (attempt < attempts) await new Promise((done) => setTimeout(done, pause * 2 ** (attempt - 1)));
  }
  throw last;
}
