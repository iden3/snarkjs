import assert from "assert";
import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

// When a beacon can not be applied, powersoftau beacon and zkey beacon log the error and return
// false without creating the new file, and the commands exit with an error status.
describe("Beacon parameters", function () {
    this.timeout(1000000000);

    const beaconHash = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

    const invalidParams = {
        "a beacon hash that is not hexadecimal": ["zz", "10"],
        "a beacon hash with an odd number of digits": ["01020", "10"],
        "a beacon hash of more than 255 bytes": ["01".repeat(256), "10"],
        "less than 2^10 iterations": [beaconHash, "9"],
        "more than 2^63 iterations": [beaconHash, "64"],
        // It was taken as 2^32 iterations
        "a number of iterations that is not a number": [beaconHash, "abc"],
    };

    let curve;
    let dir;
    let ptau;
    let ptauReduced;
    let zkey;
    let output;

    // Runs the command line and returns its exit status. A command that does not end is killed,
    // and then the status is null.
    const run = (...args) => new Promise((resolve) => {
        const child = execFile(process.execPath, ["cli.js", ...args], {timeout: 60000}, () => resolve(child.exitCode));
    });

    before(async () => {
        curve = await getCurveFromName("bn128");
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "snarkjs-test-"));
        ptau = path.join(dir, "pot.ptau");
        ptauReduced = path.join(dir, "pot_02.ptau");
        zkey = path.join(dir, "circuit.zkey");
        output = path.join(dir, "output");

        const prepared = path.join(dir, "prepared.ptau");
        await snarkjs.powersOfTau.newAccumulator(curve, 3, ptau);
        await snarkjs.powersOfTau.preparePhase2(ptau, prepared);
        await snarkjs.powersOfTau.truncate(prepared, path.join(dir, "pot_"));

        await snarkjs.zKey.newZKey(
            path.join("test", "groth16", "circuit.r1cs"),
            path.join("test", "plonk_circuit", "powersOfTau15_final.ptau"),
            zkey
        );
    });

    afterEach(() => {
        fs.rmSync(output, {force: true});
    });

    after(async () => {
        if (curve) await curve.terminate();
        if (dir) fs.rmSync(dir, {recursive: true, force: true});
    });

    for (const [name, params] of Object.entries(invalidParams)) {
        it(`powersoftau beacon rejects ${name}`, async () => {
            assert.equal(await run("powersoftau", "beacon", ptau, output, ...params), 1);
            assert.equal(await snarkjs.powersOfTau.beacon(ptau, output, "Test", ...params), false);
            assert.equal(fs.existsSync(output), false);
        });

        it(`zkey beacon rejects ${name}`, async () => {
            assert.equal(await run("zkey", "beacon", zkey, output, ...params), 1);
            assert.equal(await snarkjs.zKey.beacon(zkey, output, "Test", ...params), false);
            assert.equal(fs.existsSync(output), false);
        });
    }

    it("powersoftau beacon rejects a file that has been reduced", async () => {
        assert.equal(await run("powersoftau", "beacon", ptauReduced, output, beaconHash, "10"), 1);
        assert.equal(await snarkjs.powersOfTau.beacon(ptauReduced, output, "Test", beaconHash, 10), false);
        assert.equal(fs.existsSync(output), false);
    });

    it("the commands exit with 0 when they apply the beacon", async () => {
        assert.equal(await run("powersoftau", "beacon", ptau, output, beaconHash, "10"), 0);
        assert.equal(fs.existsSync(output), true);
        fs.rmSync(output);

        assert.equal(await run("zkey", "beacon", zkey, output, beaconHash, "10"), 0);
        assert.equal(fs.existsSync(output), true);
    });
});
