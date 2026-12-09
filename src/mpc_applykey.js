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

import * as binFileUtils from "@iden3/binfileutils";
import { Scalar } from "ffjavascript";
import { findPointOutOfSubgroupBls12381 } from "./subgroup_check.js";

/*
    The points of a ceremony file are produced by other parties (the coordinator or the previous
    contributors). The group operations assume that their operands are elements of the group of order r
    and do not check it, so the points are validated before a contribution is applied to them.

    This function throws an error unless every point of the buffer:
        - Has canonical coordinates (lower than the base field modulus)
        - Is the point at infinity or fulfills the curve equation
        - Belongs to the subgroup of order r (only needed in the groups that have a cofactor)

    buffLEM: Points in affine coordinates (little endian montgomery), as stored in the ptau and zkey files.
*/
export async function assertValidPoints(curve, groupName, buffLEM, sectionName) {
    const G = curve[groupName];
    const n8 = curve.F1.n8;             // Size of a base field element
    const sF = G.F.n8;                  // Size of a coordinate
    const sG = sF*2;                    // Size of an affine point

    if (!(buffLEM instanceof Uint8Array) || (buffLEM.byteLength % sG != 0)) {
        throw new Error(`${sectionName}: Invalid buffer of ${groupName} points`);
    }

    const nPoints = buffLEM.byteLength / sG;
    const qLE = new Uint8Array(n8);
    Scalar.toRprLE(qLE, 0, curve.q, n8);

    for (let i=0; i<nPoints; i++) {
        const o = i*sG;
        for (let c=o; c<o+sG; c+=n8) {
            if (!isLowerThan(buffLEM, c, qLE)) {
                throw new Error(`${sectionName}: Point ${i} is not valid. It has a non canonical coordinate`);
            }
        }
        const P = buffLEM.subarray(o, o+sG);
        if (!G.op1Bool("_isZeroAffine", P) && !G.op1Bool("_inCurveAffine", P)) {
            throw new Error(`${sectionName}: Point ${i} is not valid. It is not in the curve`);
        }
    }

    if (G.cofactor && curve.name == "bls12381") {
        // This curve has tests that need much shorter multiplications than the one by r
        const i = await findPointOutOfSubgroupBls12381(curve, groupName, buffLEM);
        if (i >= 0) {
            throw new Error(`${sectionName}: Point ${i} is not valid. It is not in the subgroup of order r`);
        }
    } else if (G.cofactor) {
        // A point P of the curve is in the subgroup of order r if r*P == 0, that is, if (r-1)*P == -P.
        // r-1 is the element -1 of Fr, so the multiplication can be done in parallel with batchApplyKey.
        const buffNeg = await G.batchApplyKey(buffLEM, curve.Fr.negone, curve.Fr.one);
        for (let i=0; i<nPoints; i++) {
            if (!isNegatedPoint(buffLEM, buffNeg, i*sG, sF, n8, qLE)) {
                throw new Error(`${sectionName}: Point ${i} is not valid. It is not in the subgroup of order r`);
            }
        }
    }
}

// Checks that the little endian integer of buff at offset o is lower than qLE
function isLowerThan(buff, o, qLE) {
    for (let i=qLE.length-1; i>=0; i--) {
        if (buff[o+i] < qLE[i]) return true;
        if (buff[o+i] > qLE[i]) return false;
    }
    return false;
}

// Checks that the affine point of buffNeg at offset o is the negation of the one of buffP: (x, y) -> (x, -y)
function isNegatedPoint(buffP, buffNeg, o, sF, n8, qLE) {
    for (let i=o; i<o+sF; i++) {
        if (buffP[i] != buffNeg[i]) return false;
    }
    // The y coordinates are opposite if each of their base field elements are both zero or add up to q
    for (let c=o+sF; c<o+2*sF; c+=n8) {
        let carry = 0;
        let nonZero = 0;
        let addUpToQ = true;
        for (let i=0; i<n8; i++) {
            const s = buffP[c+i] + buffNeg[c+i] + carry;
            nonZero |= s;
            if ((s & 0xFF) != qLE[i]) addUpToQ = false;
            carry = s >> 8;
        }
        if (nonZero && !(addUpToQ && carry == 0)) return false;
    }
    return true;
}

/*
    The points of a challenge file are in affine coordinates, big endian and not in montgomery form
    (uncompressed). The conversion to montgomery reduces the coordinates, so assertValidPoints, that runs
    after it, can not see if they were canonical. They are checked here, before the conversion.

    This function throws an error unless every point of the buffer is one of:
        - A point with canonical coordinates (lower than the base field modulus)
        - The point at infinity with its flag, as other implementations write it: the first byte is 0x40
          and the rest of the bytes are zero

    snarkjs writes the point at infinity with all the bytes set to zero, which fulfills the first rule.

    buffU: Points in affine coordinates (big endian, not montgomery), as stored in the challenge files.
*/
export function assertCanonicalUncompressedPoints(curve, groupName, buffU, sectionName) {
    const G = curve[groupName];
    const n8 = curve.F1.n8;             // Size of a base field element
    const sG = G.F.n8*2;                // Size of an affine point

    if (!(buffU instanceof Uint8Array) || (buffU.byteLength % sG != 0)) {
        throw new Error(`${sectionName}: Invalid buffer of ${groupName} points`);
    }

    const nPoints = buffU.byteLength / sG;
    const qBE = new Uint8Array(n8);
    Scalar.toRprBE(qBE, 0, curve.q, n8);

    for (let i=0; i<nPoints; i++) {
        const o = i*sG;
        let canonical = true;
        if (buffU[o] & 0x40) {
            // The flag of the point at infinity: nothing else can be set
            canonical = (buffU[o] == 0x40);
            for (let j=o+1; j<o+sG; j++) {
                if (buffU[j] != 0) canonical = false;
            }
        } else {
            for (let c=o; c<o+sG; c+=n8) {
                if (!isLowerThanBE(buffU, c, qBE)) canonical = false;
            }
        }
        if (!canonical) {
            throw new Error(`${sectionName}: Point ${i} is not valid. It has a non canonical coordinate`);
        }
    }
}

// Checks that the big endian integer of buff at offset o is lower than qBE
function isLowerThanBE(buff, o, qBE) {
    for (let i=0; i<qBE.length; i++) {
        if (buff[o+i] < qBE[i]) return true;
        if (buff[o+i] > qBE[i]) return false;
    }
    return false;
}

/*
    This function creates a new section in the fdTo file with id idSection.
    It multiplies the points in fdFrom by first, first*inc, first*inc^2, ....
    nPoint Times.
    It also updates the newChallengeHasher with the new points
*/

export async function applyKeyToSection(fdOld, sections, fdNew, idSection, curve, groupName, first, inc, sectionName, logger) {
    const MAX_CHUNK_SIZE = 1 << 16;
    const G = curve[groupName];
    const sG = G.F.n8*2;
    const nPoints = sections[idSection][0].size / sG;

    await binFileUtils.startReadUniqueSection(fdOld, sections,idSection );
    await binFileUtils.startWriteSection(fdNew, idSection);

    let t = first;
    for (let i=0; i<nPoints; i += MAX_CHUNK_SIZE) {
        if (logger) logger.debug(`Applying key: ${sectionName}: ${i}/${nPoints}`);
        const n= Math.min(nPoints - i, MAX_CHUNK_SIZE);
        let buff;
        buff = await fdOld.read(n*sG);
        await assertValidPoints(curve, groupName, buff, sectionName);
        buff = await G.batchApplyKey(buff, t, inc);
        await fdNew.write(buff);
        t = curve.Fr.mul(t, curve.Fr.exp(inc, n));
    }

    await binFileUtils.endWriteSection(fdNew);
    await binFileUtils.endReadSection(fdOld);
}



export async function applyKeyToChallengeSection(fdOld, fdNew, responseHasher, curve, groupName, nPoints, first, inc, formatOut, sectionName, logger) {
    const G = curve[groupName];
    const sG = G.F.n8*2;
    const chunkSize = Math.floor((1<<20) / sG);   // 128Mb chunks
    let t = first;
    for (let i=0 ; i<nPoints ; i+= chunkSize) {
        if (logger) logger.debug(`Applying key ${sectionName}: ${i}/${nPoints}`);
        const n= Math.min(nPoints-i, chunkSize );
        const buffInU = await fdOld.read(n * sG);
        assertCanonicalUncompressedPoints(curve, groupName, buffInU, sectionName);
        const buffInLEM = await G.batchUtoLEM(buffInU);
        await assertValidPoints(curve, groupName, buffInLEM, sectionName);
        const buffOutLEM = await G.batchApplyKey(buffInLEM, t, inc);
        let buffOut;
        if (formatOut == "COMPRESSED") {
            buffOut = await G.batchLEMtoC(buffOutLEM);
        } else {
            buffOut = await G.batchLEMtoU(buffOutLEM);
        }

        if (responseHasher) responseHasher.update(buffOut);
        await fdNew.write(buffOut);
        t = curve.Fr.mul(t, curve.Fr.exp(inc, n));
    }
}

