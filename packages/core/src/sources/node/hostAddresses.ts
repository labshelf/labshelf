/** Which network addresses a source may be downloaded from, and the one lookup of a host's addresses before it. */
// CONTRACT: documents/contracts/sources-mcp.md#downloads
import { promises as dns, type LookupAddress } from "node:dns";
import { BlockList, isIP } from "node:net";
import { SourceError, type HostLookup } from "./env.js";

const rangesOf = (type: "ipv4" | "ipv6", ranges: readonly (readonly [net: string, bits: number])[]): BlockList => {
  const list = new BlockList();
  for (const [net, bits] of ranges) { list.addSubnet(net, bits, type); }
  return list;
};

// Loopback, unspecified, link-local, multicast and reserved addresses, and the metadata services of clouds outside those ranges.
const NEVER_V4 = rangesOf("ipv4", [["0.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["224.0.0.0", 4], ["240.0.0.0", 4], ["100.100.100.200", 32], ["168.63.129.16", 32]]);
const PRIVATE_V4 = rangesOf("ipv4", [
  ["10.0.0.0", 8], ["100.64.0.0", 10], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
]);
// 6to4 and Teredo addresses wrap an IPv4 address, which may be any of the above.
const NEVER_V6 = rangesOf("ipv6", [["::", 128], ["::1", 128], ["fe80::", 10], ["ff00::", 8], ["fd00:ec2::254", 128], ["2002::", 16], ["2001::", 32]]);
// The only public IPv6 range; loopback, local, link-local and IPv4-mapped addresses are all outside it.
const PUBLIC_V6 = rangesOf("ipv6", [["2000::", 3]]);
const DOCUMENTATION_V6 = rangesOf("ipv6", [["2001:db8::", 32]]);

/** An address no source is ever downloaded from: this computer, its own link, a cloud's metadata service, or no address at all. */
export function isForbiddenAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4: return NEVER_V4.check(address, "ipv4");
    // A BlockList reads an IPv4-mapped address as the IPv4 address in it.
    case 6: return NEVER_V6.check(address, "ipv6") || NEVER_V4.check(address, "ipv6");
    default: return true;
  }
}

export function isPublicAddress(address: string): boolean {
  if (isForbiddenAddress(address)) { return false; }
  return isIP(address) === 4 ? !PRIVATE_V4.check(address, "ipv4") : PUBLIC_V6.check(address, "ipv6") && !DOCUMENTATION_V6.check(address, "ipv6");
}

const systemLookup: HostLookup = (host) => dns.lookup(host, { all: true });

/** @returns the host of a URL without the brackets of an IPv6 address */
export const hostNameOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, "");

/**
 * Resolves a host once; the caller connects to these addresses and does not resolve again.
 * @throws SourceError origin-unreachable when the host has no address
 */
export async function resolveHost(host: string, lookup: HostLookup = systemLookup): Promise<LookupAddress[]> {
  const family = isIP(host);
  const found = family ? [{ address: host, family }] : await lookup(host).catch(() => []);
  if (found.length === 0) { throw new SourceError("origin-unreachable", `${host} could not be found`); }
  return found.map(({ address }) => ({ address, family: isIP(address) }));
}
