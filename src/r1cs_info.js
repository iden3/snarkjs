/*
    Copyright 2018 0KIMS association.

    This file is part of snarkJS.

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

import { Scalar } from "ffjavascript";
import { readR1cs, readR1csFd } from "r1csfile";
import * as binFileUtils from "@iden3/binfileutils";

import {
    getFFlonkAdditionConstraint,
    getFFlonkConstantConstraint,
    getFFlonkMultiplicationConstraint
} from "./plonk_equation.js";
import { r1csConstraintProcessor } from "./r1cs_constraint_processor.js";
import { closeFilesWhenDone } from "./misc.js";

const bls12381r = Scalar.e("73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001", 16);
const bn128r = Scalar.e("21888242871839275222246405745257275088548364400416034343698204186575808495617");

/*
    Prints the statistics of a circuit and returns its header.

    With options.checkAdditions it also counts the constraints that the circuit has in plonk and in
    fflonk, where every r1cs constraint is turned into one or more gates. The result has them in
    nPlonkConstraints and nPlonkAdditions, and they are the ones that the setups write in the zkey.
*/
export default async function r1csInfo(r1csName, logger, options) {

    // Only the header is read: the constraints are not needed
    const cir = await readR1cs(r1csName, {loadConstraints: false, loadMap: false});

    if (Scalar.eq(cir.prime, bn128r)) {
        if (logger) logger.info("Curve: bn-128");
    } else if (Scalar.eq(cir.prime, bls12381r)) {
        if (logger) logger.info("Curve: bls12-381");
    } else {
        if (logger) logger.info(`Unknown Curve. Prime: ${Scalar.toString(cir.prime)}`);
    }
    if (logger) logger.info(`# of Wires: ${cir.nVars}`);
    if (logger) logger.info(`# of Constraints: ${cir.nConstraints}`);
    if (logger) logger.info(`# of Private Inputs: ${cir.nPrvInputs}`);
    if (logger) logger.info(`# of Public Inputs: ${cir.nPubInputs}`);
    if (logger) logger.info(`# of Labels: ${cir.nLabels}`);
    if (logger) logger.info(`# of Outputs: ${cir.nOutputs}`);

    if (options && options.checkAdditions) {
        const {nPlonkConstraints, nPlonkAdditions} = await countPlonkConstraints(r1csName, logger);
        cir.nPlonkConstraints = nPlonkConstraints;
        cir.nPlonkAdditions = nPlonkAdditions;

        if (logger) logger.info(`# of Plonk Constraints: ${nPlonkConstraints}`);
        if (logger) logger.info(`# of Plonk Additions: ${nPlonkAdditions}`);
    }

    return cir;
}

// Counts the constraints and the additions as plonk setup and fflonk setup do
async function countPlonkConstraints(r1csName, logger) {
    return await closeFilesWhenDone(async (opened) => {
        const {fd: fdR1cs, sections: sectionsR1cs} = await binFileUtils.readBinFile(r1csName, "r1cs", 1, 1 << 22, 1 << 24);
        opened(fdR1cs);
        const r1cs = await readR1csFd(fdR1cs, sectionsR1cs, {loadConstraints: false, loadCustomGates: true});

        const settings = {nVars: r1cs.nVars};
        const r1csProcessor = new r1csConstraintProcessor(r1cs.F, getFFlonkConstantConstraint, getFFlonkAdditionConstraint, getFFlonkMultiplicationConstraint, logger);

        // The setups add one constraint for every public input and output
        let nPlonkConstraints = r1cs.nOutputs + r1cs.nPubInputs;
        let nPlonkAdditions = 0;

        const bR1cs = await binFileUtils.readSection(fdR1cs, sectionsR1cs, 2);
        let bR1csPos = 0;
        for (let i = 0; i < r1cs.nConstraints; i++) {
            if ((logger) && (i !== 0) && (i % 500000 === 0)) {
                logger.debug(`processing r1cs constraints ${i}/${r1cs.nConstraints}`);
            }
            const [constraints, additions] = r1csProcessor.processR1csConstraint(settings, readLC(i), readLC(i), readLC(i));

            nPlonkConstraints += constraints.length;
            nPlonkAdditions += additions.length;
        }

        return {nPlonkConstraints, nPlonkAdditions};

        function readLC(idConstraint) {
            const lc = {};

            const nIdx = new DataView(bR1cs.buffer, bR1cs.byteOffset + bR1csPos, 4).getUint32(0, true);
            bR1csPos += 4;

            const buff = bR1cs.slice(bR1csPos, bR1csPos + (4 + r1cs.n8) * nIdx);
            bR1csPos += (4 + r1cs.n8) * nIdx;
            const buffV = new DataView(buff.buffer);
            for (let i = 0; i < nIdx; i++) {
                const idx = buffV.getUint32(i * (4 + r1cs.n8), true);
                const val = r1cs.F.fromRprLE(buff, i * (4 + r1cs.n8) + 4);
                // The same rules as in the setups
                if (idx >= r1cs.nVars) {
                    throw new Error(`r1cs file is not valid. Signal ${idx} of constraint ${idConstraint} is out of range`);
                }
                if (typeof lc[idx] !== "undefined") {
                    throw new Error(`r1cs file is not valid. Signal ${idx} is repeated in a linear combination of constraint ${idConstraint}`);
                }
                lc[idx] = val;
            }
            return lc;
        }
    });
}
