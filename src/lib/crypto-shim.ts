const webCrypto = globalThis.crypto;

export const subtle = webCrypto.subtle;
export const getRandomValues = webCrypto.getRandomValues.bind(webCrypto);
export const randomUUID = webCrypto.randomUUID?.bind(webCrypto);
export default webCrypto;
