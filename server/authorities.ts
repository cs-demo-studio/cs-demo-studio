// Who vouches for a web site.
//
// Node comes with a list of authorities of its own. A virus scanner or a company network that looks into secure connections
// signs them with an authority that is only in the list of Windows, which browsers go by. So when the certificate of a site is
// not accepted, the authorities of Windows are added, and the request is made once more.
//
// Not before that, and only roots that are valid now: Windows also keeps expired ones, and certificates that stand between a
// root and a site. The program's own Node takes the first one with the right name, and when that has expired, a site that is
// fine counts as expired too. It does not look either whether a certificate may vouch for others at all. Some in the list of
// Windows may not: they are for one site or one program on this PC.
import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { codeOf } from './files.ts';

/** The certificate of the other side was not accepted. */
export const ofCertificate = (err: unknown): boolean => /CERT|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET)/.test(codeOf(err));

/** How often the list has grown. */
let grown = 0;

/** Makes a request, and makes it again when Windows knows more authorities. (Nothing of it was sent by then.) */
export async function trusting<T>(request: () => Promise<T>): Promise<T> {
  const before = grown;
  try { return await request(); } catch (err) {
    // (another request may have added them meanwhile)
    if (!ofCertificate(err) || (before === grown && !addWindowsList())) throw err;
    return request();
  }
}

/** False when there is nothing in it that did not count before. */
function addWindowsList(): boolean {
  try {
    // (the same certificate can have its line breaks in other places)
    const oneLine = (pem: string): string => pem.replace(/\s/g, ''), now = Date.now();
    const counts = tls.getCACertificates('default'), known = new Set(counts.map(oneLine));
    const more = new Map(tls.getCACertificates('system').map((pem) => [oneLine(pem), pem] as const).filter(([line, pem]) => !known.has(line) && isRoot(pem, now)));
    if (!more.size) return false;
    tls.setDefaultCACertificates([...counts, ...more.values()]);
    grown++;
    console.log(`[web] a certificate was not accepted: ${more.size} more authorities that Windows knows count from now on`);
    return true;
  } catch (err) {
    console.warn('[web] the authorities of Windows could not be read:', err);
    return false;
  }
}

/** An authority that nobody else vouches for, and that is valid now. */
function isRoot(pem: string, now: number): boolean {
  try {
    const c = new X509Certificate(pem);
    return c.ca && c.subject === c.issuer && Date.parse(c.validFrom) < now && now < Date.parse(c.validTo);
  } catch { return false; }
}
