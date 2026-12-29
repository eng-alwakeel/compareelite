/**
 * Guards against artificial affiliate clicks: no request to Amazon may carry
 * the affiliate tag. No test here touches the network.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const { untaggedUrl, fetchOnce, checkAll } = require('../scripts/validate-amazon-links');

const TAGGED = 'https://www.amazon.com/dp/B08X1234AB?tag=compareelite-20';

/** Replaces https.request, records every URL asked for, answers with a status. */
function stubHttps(status, headers = {}) {
  const original = https.request;
  const requested = [];
  https.request = (options, onResponse) => {
    requested.push(`https://${options.hostname}${options.path}`);
    return {
      on() {},
      destroy() {},
      end() {
        onResponse({ statusCode: status, headers, resume() {}, on() {} });
      },
    };
  };
  return { requested, restore: () => { https.request = original; } };
}

describe('Affiliate links are never requested by scripts', () => {
  it('strips the tag and everything else but the product path', () => {
    expect(untaggedUrl(TAGGED)).toBe('https://www.amazon.com/dp/B08X1234AB');
    expect(untaggedUrl('https://www.amazon.com/Some-Name/dp/B08X1234AB/ref=x?th=1&tag=a-20'))
      .toBe('https://www.amazon.com/dp/B08X1234AB');
  });

  it('returns null when there is nothing safe to request', () => {
    expect(untaggedUrl('https://www.amazon.com/s?k=desk&tag=compareelite-20')).toBeNull();
    expect(untaggedUrl('')).toBeNull();
    expect(untaggedUrl(undefined)).toBeNull();
  });

  it('refuses a tagged URL without opening a connection', async () => {
    const stub = stubHttps(200);
    try {
      const result = await fetchOnce(TAGGED, 'HEAD');
      expect(result.kind).toBe('error');
      expect(stub.requested).toHaveLength(0);
    } finally {
      stub.restore();
    }
  });

  it('checks a tagged article link through its untagged page only', async () => {
    const stub = stubHttps(404);
    try {
      const item = { slug: 's', index: 0, name: 'n', link: TAGGED, asin: 'B08X1234AB' };
      const { results } = await checkAll([item], () => {}, {});
      expect(results[0].state).toBe('DEAD');
      expect(stub.requested).toEqual(['https://www.amazon.com/dp/B08X1234AB']);
    } finally {
      stub.restore();
    }
  });

  it('does not follow a redirect that adds a tag', async () => {
    const stub = stubHttps(302, { location: '/dp/B08X1234AB?tag=compareelite-20' });
    try {
      const item = { slug: 's', index: 0, name: 'n', link: TAGGED, asin: 'B08X1234AB' };
      const { results } = await checkAll([item], () => {}, {});
      expect(results[0].state).toBe('ERROR');
      expect(stub.requested).toEqual(['https://www.amazon.com/dp/B08X1234AB']);
    } finally {
      stub.restore();
    }
  });

  it('keeps link checks out of scheduled workflows', () => {
    const dir = path.join(__dirname, '..', '.github', 'workflows');
    const offenders = fs.readdirSync(dir).filter((file) => {
      const text = fs.readFileSync(path.join(dir, file), 'utf8');
      const scheduled = /^\s*schedule:/m.test(text);
      return scheduled && /node scripts\/(validate-amazon-links|fix-product-images|replace-dead-asins)/.test(text);
    });
    expect(offenders).toEqual([]);
  });
});
