import assert from "assert";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

describe("r1cs print", function () {
    this.timeout(1000000000);

    let curve;

    before(async () => {
        curve = await getCurveFromName("bn128");
    });

    after(async () => {
        await curve.terminate();
    });

    it("prints the constant term of a linear combination as a number", async () => {
        const Fr = curve.Fr;
        const syms = { varIdx2Name: ["one", "main.a", "main.b", "main.c"] };
        const r1cs = {
            curve,
            constraints: [
                // (5 + a) * (3b) - (1 + c) = 0
                [{ 0: Fr.e(5), 1: Fr.e(1) }, { 2: Fr.e(3) }, { 0: Fr.e(1), 3: Fr.e(1) }],
                // (a) * (b) - (7) = 0
                [{ 1: Fr.e(1) }, { 2: Fr.e(1) }, { 0: Fr.e(7) }],
            ],
        };

        const lines = [];
        snarkjs.r1cs.print(r1cs, syms, { info: (msg) => lines.push(msg) });

        assert.deepEqual(lines, [
            "[ 5 +main.a ] * [ 3main.b ] - [ 1 +main.c ] = 0",
            "[ main.a ] * [ main.b ] - [ 7 ] = 0",
        ]);
    });
});
