import assert from "assert";

import { blake2b } from "@noble/hashes/blake2b";
import * as misc from "../src/misc.js";

describe("Hashes of the ceremonies", function () {
    this.timeout(1000000000);

    const toHex = (buff) => Buffer.from(buff).toString("hex");

    describe("state of the response hasher that a contribution stores", function () {
        const data = new Uint8Array(1000);
        for (let i=0; i<data.length; i++) data[i] = (i*13 + 5) & 0xFF;

        // A hasher that behaves as if it had already hashed some bytes, without hashing them: the
        // counter of bytes is part of what blake2b hashes
        function hasherAfter(nBytes) {
            const hasher = blake2b.create({ dkLen: 64 });
            hasher.length = nBytes;
            return hasher;
        }

        function assertSameHasher(hasher, restored) {
            hasher.update(data.subarray(700));
            restored.update(data.subarray(700));
            assert.equal(toHex(restored.digest()), toHex(hasher.digest()));
        }

        it("is restored", async () => {
            for (const len of [0, 1, 127, 128, 129, 700]) {
                const hasher = blake2b.create({ dkLen: 64 });
                hasher.update(data.subarray(0, len));

                const partial = misc.toPartialHash(hasher);
                assert.equal(partial.byteLength, 216);

                assertSameHasher(hasher, misc.fromPartialHash(partial));
            }
        });

        it("keeps a counter of bytes of 64 bits", async () => {
            // The response of a ceremony of bn128 has more than 4 GB from the power 25
            for (const nBytes of [2**32 - 128, 2**32, 2**32 + 128, 3 * 2**32 + 1280, 12 * 2**32 + 128 * 12345]) {
                const hasher = hasherAfter(nBytes);
                hasher.update(data.subarray(0, 700));

                const partial = misc.toPartialHash(hasher);

                // 640 bytes are compressed and 60 wait in the buffer
                const view = new DataView(partial.buffer, partial.byteOffset, partial.byteLength);
                const compressed = nBytes + 640;
                assert.equal(view.getUint32(192, true), compressed % 2**32, `${nBytes} bytes`);
                assert.equal(view.getUint32(196, true), Math.floor(compressed / 2**32), `${nBytes} bytes`);
                assert.equal(view.getUint32(200, true), 60);

                assertSameHasher(hasher, misc.fromPartialHash(partial));
            }
        });
    });
});
