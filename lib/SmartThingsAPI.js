const _axios = require('axios');
const sshpk = require('sshpk');
const httpSignature = require('http-signature');
const { HttpsProxyAgent } = require('https-proxy-agent');
const baseApiUrl = "https://api.smartthings.com/v1";
const ST_KEY_URL = "https://key.smartthings.com"
const ST_API_BASE = 'https://api.smartthings.com/v1';

const axiosConfig = {};
if (process.env.https_proxy || process.env.http_proxy) {
	axiosConfig.httpsAgent = new HttpsProxyAgent(process.env.https_proxy || process.env.http_proxy);
	axiosConfig.proxy = false;
}
const axios = _axios.create(axiosConfig);

// keyId comes from the Authorization header; keep it a plain path so the key lookup can't be pointed off key.smartthings.com
const KEY_ID_PATTERN = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/;
function isValidKeyId(keyId) {
    return typeof keyId === 'string'
        && keyId.length > 1
        && keyId.indexOf('@') === -1
        && keyId.indexOf('..') === -1
        && KEY_ID_PATTERN.test(keyId);
}

const keyCache = new Map();
const KEY_CACHE_TTL = 24 * 60 * 60 * 1000;

async function getPublicKey(keyId, keyApiHost) {
    if (!isValidKeyId(keyId)) {
        throw new Error('Invalid keyId format');
    }
    const cached = keyCache.get(keyId);
    if (cached && cached.expires > Date.now()) {
        return cached.key;
    }
    const host = keyApiHost || ST_KEY_URL;
    const response = await axios.get(host + keyId, { maxRedirects: 0, timeout: 10000 });
    const cert = sshpk.parseCertificate(response.data, 'pem');
    const publicKey = cert && cert.subjectKey;
    if (!publicKey) {
        throw new Error('No public key found in certificate');
    }
    keyCache.set(keyId, { key: publicKey, expires: Date.now() + KEY_CACHE_TTL });
    return publicKey;
}

async function verifyRequest(req, keyApiHost) {
    const parsed = httpSignature.parseRequest(req, undefined);
    const publicKey = await getPublicKey(parsed.keyId, keyApiHost);
    if (!httpSignature.verifySignature(parsed, publicKey)) {
        throw new Error('Signature verification failed');
    }
    return true;
}

// confirmationUrl is attacker-influenced; restrict to smartthings https hosts to avoid SSRF
function isSmartThingsUrl(target) {
    try {
        const url = new URL(target);
        return url.protocol === 'https:'
            && (url.hostname === 'smartthings.com' || url.hostname.endsWith('.smartthings.com'));
    } catch (e) {
        return false;
    }
}

function confirmUrl(url) {
    if (!isSmartThingsUrl(url)) {
        return Promise.reject(new Error('confirmationUrl is not an allowed SmartThings https host'));
    }
    return axios.get(url, { maxRedirects: 0, timeout: 10000 });
}
function getLocations(token){
    const config = { headers: { Authorization: `Bearer ${token}` } };
    return axios.get(ST_API_BASE + '/locations', config);
}
function getLocationsRooms(token,locationId){
    const config = { headers: { Authorization: `Bearer ${token}` } };
    return axios.get(ST_API_BASE + `/locations/${locationId}/rooms`, config);
}
function getDevices(token) {
    const config = { headers: { Authorization: `Bearer ${token}` } };
    return axios.get(ST_API_BASE + `/devices`, config);
}
function getCapability(token,cpId,cpVersion){
    const config = { headers: { Authorization: `Bearer ${token}` } };
    return axios.get(ST_API_BASE + `/capabilities/${cpId}/${cpVersion || 1}`, config);
}

module.exports = {
    verifyRequest: verifyRequest,
    getPublicKey: getPublicKey,
    isValidKeyId: isValidKeyId,
    isSmartThingsUrl: isSmartThingsUrl,
    confirmUrl:confirmUrl,
    getLocations:getLocations,
    getLocationsRooms:getLocationsRooms,
    getDevices:getDevices,
    getCapability:getCapability
};
