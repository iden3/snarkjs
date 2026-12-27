import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";

import * as snarkjs from "../main.js";
import { getCurveFromName } from "../src/curves.js";

// A command must close the files that it opens, also when it stops early. Node.js throws an uncaught
// error when the garbage collector finds a file that was left open (Node.js 24 only warns).
describe("Open files", function () {
    this.timeout(1000000000);

    const ptau = path.join("test", "plonk_circuit", "powersOfTau15_final.ptau");
    const r1cs = path.join("test", "groth16", "circuit.r1cs");
    const otherR1cs = path.join("test", "circuit2", "circuit.r1cs");

    let curve;
    let dir;
    let zkeyNew;
    let zkeyContributed;

    // The file descriptors that the process has open
    const openFiles = () => fs.readdirSync("/dev/fd").length;

    // fastfile resolves the close of a file before its descriptor is released, so the descriptors
    // of the files that were closed may still be there for a moment. A file that is left open stays.
    async function assertOpenFiles(expected) {
        for (let i=0; (i<200) && (openFiles() != expected); i++) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.equal(openFiles(), expected);
    }

    before(async function () {
        // There is no list of the open files in every platform
        if (!fs.existsSync("/dev/fd")) this.skip();

        curve = await getCurveFromName("bn128");
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "snarkjs-test-"));
        zkeyNew = path.join(dir, "circuit_0000.zkey");
        zkeyContributed = path.join(dir, "circuit_0001.zkey");

        await snarkjs.zKey.newZKey(r1cs, ptau, zkeyNew);
        await snarkjs.zKey.contribute(zkeyNew, zkeyContributed, "Test", "Entropy");
    });

    after(async () => {
        if (curve) await curve.terminate();
        if (dir) fs.rmSync(dir, {recursive: true, force: true});
    });

    it("zkey verify closes its files when the zkey is valid", async () => {
        const before = openFiles();

        assert.equal(await snarkjs.zKey.verifyFromR1cs(r1cs, ptau, zkeyContributed), true);
        assert.equal(await snarkjs.zKey.verifyFromInit(zkeyNew, ptau, zkeyContributed), true);

        await assertOpenFiles(before);
    });

    it("zkey verify closes its files when the zkey is not valid", async () => {
        const before = openFiles();

        // The zkey of another circuit
        assert.equal(await snarkjs.zKey.verifyFromR1cs(otherR1cs, ptau, zkeyContributed), false);

        await assertOpenFiles(before);
    });

    it("groth16 prove closes its files when it makes the proof and when it can not", async () => {
        const before = openFiles();

        await snarkjs.groth16.prove(zkeyContributed, path.join("test", "groth16", "witness.wtns"));
        await assertOpenFiles(before);

        // The witness of another circuit
        await assert.rejects(snarkjs.groth16.prove(zkeyContributed, path.join("test", "circuit2", "witness.wtns")), /Invalid witness length/);
        await assertOpenFiles(before);
    });

    it("powersoftau beacon closes its file when the file has been reduced", async () => {
        const ptauNew = path.join(dir, "pot.ptau");
        const ptauPrepared = path.join(dir, "prepared.ptau");
        await snarkjs.powersOfTau.newAccumulator(curve, 3, ptauNew);
        await snarkjs.powersOfTau.preparePhase2(ptauNew, ptauPrepared);
        await snarkjs.powersOfTau.truncate(ptauPrepared, path.join(dir, "pot_"));

        const before = openFiles();

        assert.equal(await snarkjs.powersOfTau.beacon(path.join(dir, "pot_02.ptau"), path.join(dir, "beacon.ptau"), "Test", "0102", 10), false);

        await assertOpenFiles(before);
    });
});
