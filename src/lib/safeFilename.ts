// HTTP header VALUES must be ISO-8859-1 (Latin-1) - the Fetch/Next.js
// Headers API throws a TypeError if a Content-Disposition filename contains
// a character outside that range, which crashes the whole export with an
// unhandled 500. Record numbers can legitimately contain an en dash or
// macrons (both outside Latin-1 in practice once combined with the rest of
// the string's encoding path), so any export whose filename is built from
// one of those needs this first.
//
// This keeps the download looking sensible (strips to safe ASCII) rather
// than attempting full RFC 5987 filename* encoding, which is more correct
// but unnecessary complexity for what's essentially a record number.
export function safeFilename(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents/macrons left behind by NFKD
    .replace(/[^\x20-\x7E]/g, '-') // anything still outside printable ASCII
    .replace(/-+/g, '-')
    .trim()
}
