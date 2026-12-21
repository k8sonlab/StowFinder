// "2.0.0-beta.3" -> "beta", "2.0.0-rc.1" -> "rc"; a stable version, "dev" or nothing -> ''
export function prereleaseChannel(version) {
  const match = /^v?\d+\.\d+\.\d+-([A-Za-z]+)/.exec(String(version ?? ''));
  return match ? match[1].toLowerCase() : '';
}
