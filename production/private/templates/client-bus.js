(function () {
    var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var EXEC = 'bz:x';
    var RESULT = 'bz:y';
    var KEY_STATE = 'bz_sync_bus_k';
    var LOCAL_RESULT = '__bz:enc-result';
    var LUA_EXEC = 'sync:lua:client:execute';
    var JS_EXEC = 'sync:js:client:execute';

    function toB64(bytes) {
        var out = '';
        for (var i = 0; i < bytes.length; i += 3) {
            var n = (bytes[i] << 16);
            if (i + 1 < bytes.length) n |= (bytes[i + 1] << 8);
            if (i + 2 < bytes.length) n |= bytes[i + 2];
            out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
            out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
            out += i + 2 < bytes.length ? B64[n & 63] : '=';
        }
        return out;
    }

    function fromB64(str) {
        var clean = String(str || '').replace(/[^A-Za-z0-9+/=]/g, '');
        var out = [];
        for (var i = 0; i < clean.length; i += 4) {
            var a = B64.indexOf(clean.charAt(i));
            var b = B64.indexOf(clean.charAt(i + 1));
            var c = clean.charAt(i + 2) === '=' ? -1 : B64.indexOf(clean.charAt(i + 2));
            var d = clean.charAt(i + 3) === '=' ? -1 : B64.indexOf(clean.charAt(i + 3));
            var n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
            out.push((n >> 16) & 255);
            if (c >= 0) out.push((n >> 8) & 255);
            if (d >= 0) out.push(n & 255);
        }
        return new Uint8Array(out);
    }

    function rotr(n, x) {
        return (x >>> n) | (x << (32 - n));
    }

    function sha256(bytes) {
        var K = [
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
        ];
        var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
        var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
        var l = bytes.length;
        var bitLenHi = Math.floor(l / 0x20000000);
        var bitLenLo = (l << 3) >>> 0;
        var withOne = l + 1;
        var pad = (withOne % 64 <= 56) ? (56 - (withOne % 64)) : (120 - (withOne % 64));
        var total = withOne + pad + 8;
        var msg = new Uint8Array(total);
        msg.set(bytes);
        msg[l] = 0x80;
        msg[total - 8] = (bitLenHi >>> 24) & 255;
        msg[total - 7] = (bitLenHi >>> 16) & 255;
        msg[total - 6] = (bitLenHi >>> 8) & 255;
        msg[total - 5] = bitLenHi & 255;
        msg[total - 4] = (bitLenLo >>> 24) & 255;
        msg[total - 3] = (bitLenLo >>> 16) & 255;
        msg[total - 2] = (bitLenLo >>> 8) & 255;
        msg[total - 1] = bitLenLo & 255;
        var w = new Uint32Array(64);
        for (var off = 0; off < total; off += 64) {
            for (var i = 0; i < 16; i++) {
                var j = off + i * 4;
                w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
            }
            for (var t = 16; t < 64; t++) {
                var s0 = (rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3)) >>> 0;
                var s1 = (rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10)) >>> 0;
                w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
            }
            var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
            for (var u = 0; u < 64; u++) {
                var S1 = (rotr(6, e) ^ rotr(11, e) ^ rotr(25, e)) >>> 0;
                var ch = ((e & f) ^ (~e & g)) >>> 0;
                var temp1 = (h + S1 + ch + K[u] + w[u]) >>> 0;
                var S0 = (rotr(2, a) ^ rotr(13, a) ^ rotr(22, a)) >>> 0;
                var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
                var temp2 = (S0 + maj) >>> 0;
                h = g; g = f; f = e; e = (d + temp1) >>> 0;
                d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
            }
            h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
            h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
        }
        var digest = new Uint8Array(32);
        var hs = [h0, h1, h2, h3, h4, h5, h6, h7];
        for (var p = 0; p < 8; p++) {
            digest[p * 4] = (hs[p] >>> 24) & 255;
            digest[p * 4 + 1] = (hs[p] >>> 16) & 255;
            digest[p * 4 + 2] = (hs[p] >>> 8) & 255;
            digest[p * 4 + 3] = hs[p] & 255;
        }
        return digest;
    }

    function concatBytes(parts) {
        var n = 0;
        for (var i = 0; i < parts.length; i++) n += parts[i].length;
        var out = new Uint8Array(n);
        var o = 0;
        for (var j = 0; j < parts.length; j++) {
            out.set(parts[j], o);
            o += parts[j].length;
        }
        return out;
    }

    function hmacSha256(key, data) {
        var block = new Uint8Array(64);
        if (key.length > 64) key = sha256(key);
        block.set(key);
        var ipad = new Uint8Array(64);
        var opad = new Uint8Array(64);
        for (var i = 0; i < 64; i++) {
            ipad[i] = block[i] ^ 0x36;
            opad[i] = block[i] ^ 0x5c;
        }
        return sha256(concatBytes([opad, sha256(concatBytes([ipad, data]))]));
    }

    function u32be(n) {
        return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
    }

    function keystream(key, iv, len) {
        var out = new Uint8Array(len);
        var offset = 0;
        var block = 0;
        while (offset < len) {
            var digest = sha256(concatBytes([key, iv, u32be(block)]));
            var n = Math.min(32, len - offset);
            out.set(digest.subarray(0, n), offset);
            offset += n;
            block++;
        }
        return out;
    }

    function xorBytes(a, b) {
        var out = new Uint8Array(a.length);
        for (var i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
        return out;
    }

    function utf8Encode(str) {
        var out = [];
        for (var i = 0; i < str.length; i++) {
            var c = str.charCodeAt(i);
            if (c < 0x80) out.push(c);
            else if (c < 0x800) {
                out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
            } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
                var c2 = str.charCodeAt(++i);
                var cp = 0x10000 + ((c & 0x3ff) << 10) + (c2 & 0x3ff);
                out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
            } else {
                out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            }
        }
        return new Uint8Array(out);
    }

    function utf8Decode(bytes) {
        var out = '';
        var i = 0;
        while (i < bytes.length) {
            var c = bytes[i++];
            if (c < 0x80) out += String.fromCharCode(c);
            else if (c < 0xe0) out += String.fromCharCode(((c & 31) << 6) | (bytes[i++] & 63));
            else if (c < 0xf0) {
                out += String.fromCharCode(((c & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63));
            } else {
                var cp = ((c & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
                cp -= 0x10000;
                out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
            }
        }
        return out;
    }

    function macEqual(a, b) {
        if (a.length !== b.length) return false;
        var diff = 0;
        for (var i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
        return diff === 0;
    }

    function busOpen(key, env) {
        if (!env || env.v !== 2) return null;
        var iv = fromB64(env.iv);
        var ct = fromB64(env.ct);
        var mac = fromB64(env.mac);
        var expected = hmacSha256(key, concatBytes([iv, ct]));
        if (!macEqual(mac, expected)) return null;
        return utf8Decode(xorBytes(ct, keystream(key, iv, ct.length)));
    }

    function busSeal(key, plaintext) {
        var iv = new Uint8Array(16);
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(iv);
        else for (var i = 0; i < 16; i++) iv[i] = (Math.random() * 256) & 255;
        var pt = utf8Encode(plaintext);
        var ct = xorBytes(pt, keystream(key, iv, pt.length));
        var mac = hmacSha256(key, concatBytes([iv, ct]));
        return { v: 2, iv: toB64(iv), ct: toB64(ct), mac: toB64(mac) };
    }

    function currentKey() {
        try {
            var v = GlobalState[KEY_STATE];
            if (typeof v === 'string' && v.length > 20) return fromB64(v);
        } catch (e) {}
        return null;
    }

    onNet(EXEC, function (env) {
        var key = currentKey();
        if (!key) return;
        var text = busOpen(key, env);
        if (!text) return;
        var msg;
        try { msg = JSON.parse(text); } catch (e) { return; }
        if (!msg || !msg.code) return;
        if (msg.kind === 'lua') emit(LUA_EXEC, msg.code);
        else if (msg.kind === 'js') emit(JS_EXEC, msg.code);
    });

    on(LOCAL_RESULT, function (kind, result) {
        var key = currentKey();
        if (!key) return;
        emitNet(RESULT, busSeal(key, JSON.stringify({
            kind: kind,
            result: String(result == null ? '' : result)
        })));
    });
})();
