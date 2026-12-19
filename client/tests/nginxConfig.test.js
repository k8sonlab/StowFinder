import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The app image uses client/nginx.conf; the Helm chart mounts its own copy from the ConfigMap.
// Both must keep the same security rules, so this test reads them side by side.
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const CONFIGS = {
  'client/nginx.conf': read('../nginx.conf'),
  'helm ConfigMap': read('../../helm/stowfinder/templates/configmap.yaml')
};

// The text of every `location ... { ... }` block (nginx drops inherited add_header lines in a block that has its own)
function locationBlocks(config) {
  const blocks = [];
  const pattern = /location\s+[^{]+\{/g;
  let match;
  while ((match = pattern.exec(config))) {
    let depth = 1;
    let i = pattern.lastIndex;
    while (depth > 0 && i < config.length) {
      if (config[i] === '{') depth += 1;
      if (config[i] === '}') depth -= 1;
      i += 1;
    }
    blocks.push(config.slice(match.index, i));
  }
  return blocks;
}

const csp = (config) => config.match(/add_header Content-Security-Policy "([^"]+)"/)?.[1];

describe.each(Object.entries(CONFIGS))('%s', (name, config) => {
  it('sends the security headers on every response', () => {
    for (const header of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Content-Security-Policy']) {
      expect(config).toContain(`add_header ${header} `);
    }
    expect(config).not.toContain('X-XSS-Protection');
  });

  it('forbids inline scripts and plugins in the content security policy', () => {
    const policy = csp(config);
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toMatch(/script-src 'self'(;|$)/);
    expect(policy).not.toMatch(/script-src[^;]*unsafe/);
  });

  it('never sets add_header inside a location, which would drop the headers above', () => {
    for (const block of locationBlocks(config)) expect(block).not.toContain('add_header');
  });

  it('revalidates the service worker and manifest but caches hashed assets', () => {
    const worker = locationBlocks(config).find((block) => block.includes('sw\\.js'));
    expect(worker).toContain('expires -1');
    expect(locationBlocks(config).some((block) => block.includes('expires 1y'))).toBe(true);
  });

  it('lets a whole backup be uploaded through the API proxy and shows one copy of the security headers', () => {
    const api = locationBlocks(config).find((block) => block.startsWith('location /api/'));
    expect(api).toContain('client_max_body_size 200m');
    for (const header of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Content-Security-Policy']) {
      expect(api).toContain(`proxy_hide_header ${header}`);
    }
  });

  it('writes JSON access lines with a request id and passes the same id to the API', () => {
    expect(config).toContain('log_format inventory_access escape=json');
    for (const field of ['"type":"access"', '"request_id":"$req_id"', '"user_agent":"$http_user_agent"', '"forwarded_for":"$http_x_forwarded_for"']) {
      expect(config).toContain(field);
    }
    expect(config).toMatch(/map \$http_x_request_id \$req_id \{\s+default \$request_id;/);
    expect(config).toContain('"~^[A-Za-z0-9._-]{8,64}$" $http_x_request_id;');
    const api = locationBlocks(config).find((block) => block.startsWith('location /api/'));
    expect(api).toContain('proxy_set_header X-Request-Id $req_id;');
    expect(config).not.toContain('$args');
    expect(config).not.toContain('$request_uri');
  });

  it('passes on the gateway\'s X-Forwarded-Proto so sign-in cookies get the Secure flag over HTTPS', () => {
    expect(config).toMatch(/map \$http_x_forwarded_proto \$forwarded_proto \{\s+default \$http_x_forwarded_proto;\s+"" \$scheme;/);
    expect(config).toContain('proxy_set_header X-Forwarded-Proto $forwarded_proto;');
  });
});

it('both configurations use the same content security policy', () => {
  const [a, b] = Object.values(CONFIGS).map(csp);
  expect(a).toBe(b);
});

it('index.html has no inline script, so the content security policy can forbid them', () => {
  const html = read('../index.html');
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  expect(html).toContain('/theme-init.js');
});
