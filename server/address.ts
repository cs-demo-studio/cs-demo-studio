// Which addresses the program may ask when somebody else names them: a demo, or the page of a demo site.
// Only http and https, and only hosts on the internet. An address of this PC or of the local network is
// refused, also when a name only resolves to one.
import dns from 'node:dns';
import net from 'node:net';
import os from 'node:os';

const PRIVATE = new net.BlockList();
for (const [a, n] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
  // (not 198.18.0.0/15: no home network has it, and programs that lead the traffic of a PC through a proxy give every web site an address from there)
] as [string, number][]) PRIVATE.addSubnet(a, n, 'ipv4');
for (const [a, n] of [
  ['::', 127], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['64:ff9b:1::', 48], ['2002::', 16],
] as [string, number][]) PRIVATE.addSubnet(a, n, 'ipv6');

/** The addresses of this PC, and with IPv6 the networks it is in: they are ones on the internet, and every site that
 *  is asked sees them. */
function ownNetworks(): net.BlockList {
  const own = new net.BlockList();
  for (const i of Object.values(os.networkInterfaces()).flat()) {
    if (i?.family === 'IPv4') own.addAddress(i.address, 'ipv4');
    else if (i?.cidr) own.addSubnet(i.address, Number(i.cidr.split('/')[1]), 'ipv6');
  }
  return own;
}

/** Whether an IP address is one on the internet (not this PC, not the local network, not reserved). */
export function isPublicAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return !PRIVATE.check(ip, 'ipv4') && !ownNetworks().check(ip, 'ipv4');
  if (v === 6) {
    // an IPv4 address written as IPv6 (::ffff:10.0.0.1), or reached through it (64:ff9b::a00:1), counts as that IPv4 address
    const m = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4}))$/i.exec(ip);
    if (m?.[1]) return isPublicAddress(m[1]);
    if (m) {
      const hi = parseInt(m[2] ?? '0', 16), lo = parseInt(m[3], 16);
      return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return !PRIVATE.check(ip, 'ipv6') && !ownNetworks().check(ip, 'ipv6');
  }
  return false;
}

/** The address as a URL when it may be asked, else what is wrong with it, to go after "The address ...". */
export function mayAsk(address: string, allowLocal = false): URL | string {
  let u: URL;
  try { u = new URL(address); } catch { return 'is not a web address.'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'is not a web address.';
  if (u.username || u.password) return 'carries a user name, which is not allowed.';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) return 'has no host.';
  const port = Number(u.port || 0);
  if (port && port < 1024 && port !== 443 && !(port >= 80 && port < 90) && !(port >= 800 && port < 900)) return 'is not one of a web server.';
  if (!allowLocal) {
    if (/^localhost$/i.test(host) || /\.localhost$/i.test(host)) return 'points at this PC.';
    if (net.isIP(host) && !isPublicAddress(host)) return 'points at this PC or the local network.';
  }
  return u;
}

/** DNS lookup for the connection itself: only addresses on the internet are handed on, so a name
 *  that resolves to this PC or the local network cannot be connected to. For a host that is known to be a local
 *  one it is the other way round: a name on the internet that changes does not get that permission. */
export function guardedLookup(allowLocal = false): net.LookupFunction {
  return (hostname, options, callback) => {
    const o = typeof options === 'object' && options ? options : {};
    dns.lookup(hostname, { ...o, all: true }, (err, found) => {
      if (err) { (callback as (e: Error) => void)(err); return; }
      const list = (found as dns.LookupAddress[]).filter((a) => isPublicAddress(a.address) !== allowLocal);
      if (!list.length) {
        (callback as (e: Error) => void)(new Error('the address points at this PC or the local network'));
        return;
      }
      if ((o as dns.LookupAllOptions).all) (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
      else (callback as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
    });
  };
}
