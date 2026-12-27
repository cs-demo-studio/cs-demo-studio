// The public halves of the keys that sign updates (Ed25519, base64 of the SPKI form), as
// tools/update-key.ts prints them: the main key and a spare one that is kept somewhere else.
// The program installs an update only when its latest.yml is signed by one of these keys
// (electron/updatecheck.ts). While the list is empty nothing is checked.
//
// Copies that are already installed know only the keys they were built with. So a key is never
// replaced in one step: a release signed with a key they know has to bring the new one.
export const UPDATE_KEYS: readonly string[] = [
  'MCowBQYDK2VwAyEARvTU0zm/wbo/ARLYvXOi3udUqGQOpvo/ygo6NJTSBRQ=', // main, 2026-12-27
  'MCowBQYDK2VwAyEAanAhpBQbLXzuNZsaRzzTB75xEpS932jNuK8t1oH9pD0=', // spare, 2026-12-27
];
