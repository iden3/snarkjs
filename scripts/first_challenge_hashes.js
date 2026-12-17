/*
    Calculates the hashes of the first challenge of the ceremonies of every curve and power, and
    writes them in src/powersoftau_first_challenges.js

    The first challenge is the one where every point is the generator. Its hash only depends on the
    curve and on the power, and calculating it means hashing the whole challenge: this takes some
    minutes for the biggest powers.

    Usage: node scripts/first_challenge_hashes.js
*/

import fs from "fs";
import { fileURLToPath } from "url";
import { getCurveFromName } from "../src/curves.js";
import { computeFirstChallengeHash } from "../src/powersoftau_utils.js";
import { byteArray2hex } from "../src/misc.js";

const CURVES = ["bn128", "bls12381"];
const MAX_POWER = 28;

const outFileName = fileURLToPath(new URL("../src/powersoftau_first_challenges.js", import.meta.url));

async function run() {
    const current = fs.readFileSync(outFileName, "utf8");
    const header = current.slice(0, current.indexOf("export default"));

    let body = "export default {\n";
    for (const curveName of CURVES) {
        const curve = await getCurveFromName(curveName, {singleThread: true});
        body += `    ${curveName}: {\n`;
        for (let power=1; power<=MAX_POWER; power++) {
            const hash = byteArray2hex(computeFirstChallengeHash(curve, power));
            console.log(`${curveName} ${power}: ${hash}`);
            body += `        ${power}: "${hash}",\n`;
        }
        body += "    },\n";
        await curve.terminate();
    }
    body += "};\n";

    fs.writeFileSync(outFileName, header + body);
}

run().then(() => {
    process.exit(0);
}, (err) => {
    console.log(err.stack);
    process.exit(1);
});
