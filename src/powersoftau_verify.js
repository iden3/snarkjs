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

import { blake2b } from "@noble/hashes/blake2b";
import * as utils from "./powersoftau_utils.js";
import * as keyPair from "./keypair.js";
import * as binFileUtils from "@iden3/binfileutils";
import * as misc from "./misc.js";
const sameRatio = misc.sameRatio;

// Points that a thread processes in each of its tasks, at most. The multiexp of a thread is as fast
// for any number of points between 2^14 and 2^18, and with small tasks the work is shared better
// between cores of different speeds and less memory is in use.
const MAX_POINTS_PER_TASK = 1 << 16;
// With less points, a task takes longer to start than to run
const MIN_POINTS_PER_TASK = 1 << 10;
// Number of points between two messages of progress
const POINTS_PER_LOG = 1 << 22;

async function verifyContribution(curve, cur, prev, logger) {
    let sr;
    if (cur.type == 1) {    // Verify the beacon.
        const beaconKey = await utils.keyFromBeacon(curve, prev.nextChallenge, cur.beaconHash, cur.numIterationsExp);

        if (!curve.G1.eq(cur.key.tau.g1_s, beaconKey.tau.g1_s)) {
            if (logger) logger.error(`BEACON key (tauG1_s) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
        if (!curve.G1.eq(cur.key.tau.g1_sx, beaconKey.tau.g1_sx)) {
            if (logger) logger.error(`BEACON key (tauG1_sx) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
        if (!curve.G2.eq(cur.key.tau.g2_spx, beaconKey.tau.g2_spx)) {
            if (logger) logger.error(`BEACON key (tauG2_spx) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }

        if (!curve.G1.eq(cur.key.alpha.g1_s, beaconKey.alpha.g1_s)) {
            if (logger) logger.error(`BEACON key (alphaG1_s) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
        if (!curve.G1.eq(cur.key.alpha.g1_sx, beaconKey.alpha.g1_sx)) {
            if (logger) logger.error(`BEACON key (alphaG1_sx) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
        if (!curve.G2.eq(cur.key.alpha.g2_spx, beaconKey.alpha.g2_spx)) {
            if (logger) logger.error(`BEACON key (alphaG2_spx) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }

        if (!curve.G1.eq(cur.key.beta.g1_s, beaconKey.beta.g1_s)) {
            if (logger) logger.error(`BEACON key (betaG1_s) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
        if (!curve.G1.eq(cur.key.beta.g1_sx, beaconKey.beta.g1_sx)) {
            if (logger) logger.error(`BEACON key (betaG1_sx) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
        if (!curve.G2.eq(cur.key.beta.g2_spx, beaconKey.beta.g2_spx)) {
            if (logger) logger.error(`BEACON key (betaG2_spx) is not generated correctly in challenge #${cur.id}  ${cur.name || ""}` );
            return false;
        }
    }

    cur.key.tau.g2_sp = curve.G2.toAffine(keyPair.getG2sp(curve, 0, prev.nextChallenge, cur.key.tau.g1_s, cur.key.tau.g1_sx));
    cur.key.alpha.g2_sp = curve.G2.toAffine(keyPair.getG2sp(curve, 1, prev.nextChallenge, cur.key.alpha.g1_s, cur.key.alpha.g1_sx));
    cur.key.beta.g2_sp = curve.G2.toAffine(keyPair.getG2sp(curve, 2, prev.nextChallenge, cur.key.beta.g1_s, cur.key.beta.g1_sx));

    sr = await sameRatio(curve, cur.key.tau.g1_s, cur.key.tau.g1_sx, cur.key.tau.g2_sp, cur.key.tau.g2_spx);
    if (sr !== true) {
        if (logger) logger.error("INVALID key (tau) in challenge #"+cur.id);
        return false;
    }

    sr = await sameRatio(curve, cur.key.alpha.g1_s, cur.key.alpha.g1_sx, cur.key.alpha.g2_sp, cur.key.alpha.g2_spx);
    if (sr !== true) {
        if (logger) logger.error("INVALID key (alpha) in challenge #"+cur.id);
        return false;
    }

    sr = await sameRatio(curve, cur.key.beta.g1_s, cur.key.beta.g1_sx, cur.key.beta.g2_sp, cur.key.beta.g2_spx);
    if (sr !== true) {
        if (logger) logger.error("INVALID key (beta) in challenge #"+cur.id);
        return false;
    }

    sr = await sameRatio(curve, prev.tauG1, cur.tauG1, cur.key.tau.g2_sp, cur.key.tau.g2_spx);
    if (sr !== true) {
        if (logger) logger.error("INVALID tau*G1. challenge #"+cur.id+" It does not follow the previous contribution");
        return false;
    }

    sr = await sameRatio(curve,  cur.key.tau.g1_s, cur.key.tau.g1_sx, prev.tauG2, cur.tauG2);
    if (sr !== true) {
        if (logger) logger.error("INVALID tau*G2. challenge #"+cur.id+" It does not follow the previous contribution");
        return false;
    }

    sr = await sameRatio(curve, prev.alphaG1, cur.alphaG1, cur.key.alpha.g2_sp, cur.key.alpha.g2_spx);
    if (sr !== true) {
        if (logger) logger.error("INVALID alpha*G1. challenge #"+cur.id+" It does not follow the previous contribution");
        return false;
    }

    sr = await sameRatio(curve, prev.betaG1, cur.betaG1, cur.key.beta.g2_sp, cur.key.beta.g2_spx);
    if (sr !== true) {
        if (logger) logger.error("INVALID beta*G1. challenge #"+cur.id+" It does not follow the previous contribution");
        return false;
    }

    sr = await sameRatio(curve,  cur.key.beta.g1_s, cur.key.beta.g1_sx, prev.betaG2, cur.betaG2);
    if (sr !== true) {
        if (logger) logger.error("INVALID beta*G2. challenge #"+cur.id+"It does not follow the previous contribution");
        return false;
    }

    if (logger) logger.info("Powers Of tau file OK!");
    return true;
}

/*
    Verification of a powers of tau file. N = 2^power, and tau, alpha and beta are the secrets of the
    last contribution, whose points tau*G1, tau*G2, alpha*G1, beta*G1 and beta*G2 are in the file.

    1. The contributions. Each one is checked against the previous one with its public key.

    2. The powers (sections 2 to 6). With random scalars r_i of 32 bits, a multiexp of each section gives

            R1 = sum r_i*P_i      R2 = sum r_i*P_(i+1)       i < 2N-2      P_i: points of tauG1
            A  = sum r_i*P_i      B  = sum r_i*Q_i           i < N         Q_i: points of tauG2
            SA = sum r_i*X_i      SB = sum r_i*Y_i           i < N         X_i, Y_i: alphaTauG1, betaTauG1

       and four pairings check that R2 = tau*R1 (so P_i = tau^i*G1, because P_0 = G1), that B is A in G2
       (so Q_i = tau^i*G2), that SA = alpha*A and that SB = beta*A.

    3. The Lagrange evaluations (sections 12 to 15). The level p of a section has the n = 2^p points
       L_j(tau)*P (or alpha*, beta*) where L_j is the Lagrange polynomial j of the domain of the
       n-th roots of unity. tauG1 has the levels 0..power+1 and the others 0..power.

       3.1 Links. The points of the levels 0..power are tied to the same points of the other sections
           and, each level p, to the next level of tauG1, with random scalars r_j of 32 bits:

            S1 = sum r_j*L12_j    S2 = sum r_j*L13_j    SA = sum r_j*L14_j    SB = sum r_j*L15_j
            E  = sum r_j*L12'_2j  (the even points of the level p+1 of tauG1)

           2*E = (tau^n + 1)*S1 in each level, because L'_2j(x) = L_j(x)*(x^n + 1)/2. And with the
           sums of all the levels, S2 is S1 in G2, SA = alpha*S1 and SB = beta*S1.

           With them, all the levels of all the sections are right if the level `power` of tauG1 is.

       3.2 Anchors. The two top levels of tauG1 are checked against the powers of tau. If the points of a
           level are the Lagrange evaluations, then for a polynomial f of lower degree than the size of
           the level, sum f(w^j)*L_j = f(tau)*G1. With f(x) = 1 + z*x + ... + (z*x)^d for a random z of
           the field, both sides have a closed form: the scalars are f(w^j) = ((z*w^j)^(d+1) - 1)/(z*w^j - 1)
           and f(tau)*(z*tau - 1) = (z*tau)^(d+1) - 1 is checked with a pairing against U = z*tau*G2 - G2.
           It is a multiexp of the level with scalars of the size of the field, with no FFT.

            - Level `power`: d = N-1
            - Level `power`+1: d = 2N-2. This level is written by `preparephase2` with the powers
              0..2N-2, that are all the file has, and it is copied from a bigger file by `truncate`.
              The polynomials of degree 2N-2 or less have the same result in both cases.

    The pairings do not see the part of a point that is out of the subgroup of order r, so the results of
    the multiexps are also checked to be in it.
*/
export default async function verify(tauFilename, logger) {
    // The file is closed also when the verification stops because something does not match
    return await misc.closeFilesWhenDone((opened) => verifyPowersOfTau(opened, tauFilename, logger));
}

async function verifyPowersOfTau(opened, tauFilename, logger) {
    // The points are read in pieces of some MB
    const {fd, sections} = await binFileUtils.readBinFile(tauFilename, "ptau", 1, 1<<25, 1<<20);
    opened(fd);
    const {curve, power, ceremonyPower} = await utils.readPTauHeader(fd, sections);
    const contrs = await utils.readContributions(fd, curve, sections);
    const ctx = {curve, fd, sections, power, logger};

    if (logger) logger.debug("power: 2**" + power);
    // Verify Last contribution

    if (logger) logger.debug("Computing initial contribution hash");
    const initialContribution = {
        tauG1: curve.G1.g,
        tauG2: curve.G2.g,
        alphaG1: curve.G1.g,
        betaG1: curve.G1.g,
        betaG2: curve.G2.g,
        nextChallenge: utils.calculateFirstChallengeHash(curve, ceremonyPower, logger),
        responseHash: blake2b.create({ dkLen: 64 }).digest()
    };

    if (contrs.length == 0) {
        if (logger) logger.error("This file has no contribution! It cannot be used in production");
        return false;
    }

    let prevContr;
    if (contrs.length>1) {
        prevContr = contrs[contrs.length-2];
    } else {
        prevContr = initialContribution;
    }
    const curContr = contrs[contrs.length-1];
    if (logger) logger.debug("Validating contribution #"+contrs[contrs.length-1].id);
    const res = await verifyContribution(curve, curContr, prevContr, logger);
    if (!res) return false;


    const nextContributionHasher = misc.createFastBlake2b();
    nextContributionHasher.update(curContr.responseHash);

    // Verify powers and compute nextChallengeHash
    if (!await verifyPowers(ctx, curContr, nextContributionHasher)) return false;

    const nextContributionHash = nextContributionHasher.digest();

    // Check the nextChallengeHash
    if (power == ceremonyPower) {
        if (!misc.hashIsEqual(nextContributionHash,curContr.nextChallenge)) {
            if (logger) logger.error("Hash of the values does not match the next challenge of the last contributor in the contributions section");
            return false;
        }
    }

    if (logger) logger.info(misc.formatHash(nextContributionHash, "Next challenge hash: "));

    // Verify Previous contributions

    printContribution(curContr, prevContr);
    for (let i = contrs.length-2; i>=0; i--) {
        const curContr = contrs[i];
        const prevContr =  (i>0) ? contrs[i-1] : initialContribution;
        const res = await verifyContribution(curve, curContr, prevContr, logger);
        if (!res) return false;
        printContribution(curContr, prevContr, logger);
    }
    if (logger) logger.info("-----------------------------------------------------");

    if ((!sections[12]) || (!sections[13]) || (!sections[14]) || (!sections[15])) {
        if (logger) logger.warn(
            "this file does not contain phase2 precalculated values. Please run: \n" +
            "   snarkjs \"powersoftau preparephase2\" to prepare this file to be used in the phase2 ceremony."
        );
    } else {
        if (!await verifyLagrange(ctx, curContr)) return false;
    }

    if (logger) logger.info("Powers of Tau Ok!");

    return true;

    function printContribution(curContr, prevContr) {
        if (!logger) return;
        logger.info("-----------------------------------------------------");
        logger.info(`Contribution #${curContr.id}: ${curContr.name ||""}`);

        logger.info(misc.formatHash(curContr.nextChallenge, "Next Challenge: "));

        const buffV  = new Uint8Array(curve.G1.F.n8*2*6+curve.G2.F.n8*2*3);
        utils.toPtauPubKeyRpr(buffV, 0, curve, curContr.key, false);

        const responseHasher =  misc.fromPartialHash(curContr.partialHash);
        responseHasher.update(buffV);
        const responseHash = responseHasher.digest();

        logger.info(misc.formatHash(responseHash, "Response Hash:"));

        logger.info(misc.formatHash(prevContr.nextChallenge, "Response Hash:"));

        if (curContr.type == 1) {
            logger.info(`Beacon generator: ${misc.byteArray2hex(curContr.beaconHash)}`);
            logger.info(`Beacon iterations Exp: ${curContr.numIterationsExp}`);
        }

    }
}

/*
    Checks that the sections 2 to 6 have the powers of the last contribution (see 2. above), and gives
    their points to the hasher as they are in a challenge file, to get the hash of the next challenge.
*/
async function verifyPowers(ctx, curContr, hasher) {
    const {curve, fd, power, logger} = ctx;
    const {G1, G2} = curve;
    const sG1 = G1.F.n8*2;
    const sG2 = G2.F.n8*2;
    const N = 2 ** power;

    const pTauG1 = sectionPos(ctx, 2, (2*N-1)*sG1);
    const pTauG2 = sectionPos(ctx, 3, N*sG2);
    const pAlphaTauG1 = sectionPos(ctx, 4, N*sG1);
    const pBetaTauG1 = sectionPos(ctx, 5, N*sG1);
    const pBetaG2 = sectionPos(ctx, 6);

    // The scalars of the first N powers are kept, because the four sections use them
    const scalars = new Uint8Array(N*4);
    for (let i=0; i<scalars.byteLength; i += 1<<24) {
        scalars.set(misc.getRandomBytes(Math.min(1<<24, scalars.byteLength - i)), i);
    }

    let sr;

    // Verify Section tau*G1
    if (logger) logger.debug("Verifying powers in tau*G1 section");
    const first1 = await fd.read(2*sG1, pTauG1);
    if (!G1.eq(G1.g, G1.fromRprLEM(first1, 0))) {
        if (logger) logger.error("First element of tau*G1 section must be the generator");
        return false;
    }
    if (!G1.eq(curContr.tauG1, G1.fromRprLEM(first1, sG1))) {
        if (logger) logger.error("Second element of tau*G1 section does not match the one in the contribution section");
        return false;
    }
    // The N first points are the ones that the other sections are compared with
    const rTau1Low = await processPoints("G1", "tauG1", pTauG1, 0, N, 2*N-1, true);
    const rTau1High = await processPoints("G1", "tauG1", pTauG1, N, 2*N-1, 2*N-1, true);
    const A = rTau1Low.R1;
    const R1 = G1.add(rTau1Low.R1, rTau1High.R1);
    const R2 = G1.add(rTau1Low.R2, rTau1High.R2);
    if (!checkValidPoints(ctx, "tauG1", G1, [A, R1, R2])) return false;
    sr = await sameRatio(curve, R1, R2, G2.g, curContr.tauG2);
    if (sr !== true) {
        if (logger) logger.error("tauG1 section. Powers do not match");
        return false;
    }

    // Verify Section tau*G2
    if (logger) logger.debug("Verifying powers in tau*G2 section");
    const first2 = await fd.read(2*sG2, pTauG2);
    if (!G2.eq(G2.g, G2.fromRprLEM(first2, 0))) {
        if (logger) logger.error("First element of tau*G2 section must be the generator");
        return false;
    }
    if (!G2.eq(curContr.tauG2, G2.fromRprLEM(first2, sG2))) {
        if (logger) logger.error("Second element of tau*G2 section does not match the one in the contribution section");
        return false;
    }
    const B = (await processPoints("G2", "tauG2", pTauG2, 0, N, N, false)).R1;
    if (!checkValidPoints(ctx, "tauG2", G2, [B])) return false;
    sr = await sameRatio(curve, G1.g, A, G2.g, B);
    if (sr !== true) {
        if (logger) logger.error("tauG2 section. Powers do not match");
        return false;
    }

    // Verify Section alpha*tau*G1
    if (logger) logger.debug("Verifying powers in alpha*tau*G1 section");
    if (!G1.eq(curContr.alphaG1, G1.fromRprLEM(await fd.read(sG1, pAlphaTauG1), 0))) {
        if (logger) logger.error("First element of alpha*tau*G1 section (alpha*G1) does not match the one in the contribution section");
        return false;
    }
    const SA = (await processPoints("G1", "alphatauG1", pAlphaTauG1, 0, N, N, false)).R1;
    if (!checkValidPoints(ctx, "alphaTauG1", G1, [SA])) return false;
    sr = await sameRatio(curve, curContr.alphaG1, SA, G2.g, B);
    if (sr !== true) {
        if (logger) logger.error("alphaTauG1 section. Powers do not match");
        return false;
    }

    // Verify Section beta*tau*G1
    if (logger) logger.debug("Verifying powers in beta*tau*G1 section");
    if (!G1.eq(curContr.betaG1, G1.fromRprLEM(await fd.read(sG1, pBetaTauG1), 0))) {
        if (logger) logger.error("First element of beta*tau*G1 section (beta*G1) does not match the one in the contribution section");
        return false;
    }
    const SB = (await processPoints("G1", "betatauG1", pBetaTauG1, 0, N, N, false)).R1;
    if (!checkValidPoints(ctx, "betaTauG1", G1, [SB])) return false;
    sr = await sameRatio(curve, A, SB, G2.g, curContr.betaG2);
    if (sr !== true) {
        if (logger) logger.error("betaTauG1 section. Powers do not match");
        return false;
    }

    //Verify Beta G2
    const betaG2 = G2.fromRprLEM(await fd.read(sG2, pBetaG2), 0);
    const buffUv = new Uint8Array(sG2);
    G2.toRprUncompressed(buffUv, 0, betaG2);
    hasher.update(buffUv);
    if (!G2.eq(curContr.betaG2, betaG2)) {
        if (logger) logger.error("betaG2 element in betaG2 section does not match the one in the contribution section");
        return false;
    }

    return true;

    /*
        Hashes the points [from, to) of a section and calculates their multiexp with the scalars.

        A point i has a scalar if i < N, and in tauG1 (pairs) if i < 2N-2. The scalars of the points
        before N are the ones that are kept, and the rest are new: [from, to) must not cross N.

        R1: sum r_i*P_i
        R2: sum r_i*P_(i+1)    Only with pairs
    */
    async function processPoints(groupName, sectionName, pSection, from, to, nPoints, pairs) {
        const G = curve[groupName];
        const sG = G.F.n8*2;
        const nScalars = pairs ? nPoints - 1 : nPoints;
        const nTask = pointsPerTask(curve, N);

        let R1 = G.zero;
        let R2 = G.zero;
        let nDone = from;

        await runTasks(curve, Math.ceil((to - from) / nTask), 1, async (i) => {
            const first = from + i*nTask;
            const n = Math.min(nTask, to - first);
            // Points of the piece that have a scalar. The last point of tauG1 does not start a pair
            const nS = Math.max(Math.min(first + n, nScalars) - first, 0);

            const buffBases = await fd.read(Math.max(n, pairs ? nS + 1 : nS)*sG, pSection + first*sG);
            const buffScalars = (first + nS <= N) ? scalars.slice(first*4, (first + nS)*4) : misc.getRandomBytes(nS*4);

            return await powersTask(curve, groupName, buffBases, buffScalars, n, pairs);
        }, (res) => {
            hasher.update(res.hashed);
            R1 = G.add(R1, res.R1);
            if (pairs) R2 = G.add(R2, res.R2);

            const nBefore = nDone;
            nDone += res.hashed.byteLength / sG;
            if ((logger) && (Math.floor(nBefore / POINTS_PER_LOG) != Math.floor(nDone / POINTS_PER_LOG))) {
                logger.debug(`points relations: ${sectionName}: ${nDone}/${nPoints}`);
            }
        });

        return {R1, R2};
    }
}

/*
    Checks the sections 12 to 15: the Lagrange evaluations that `preparephase2` calculates (see 3. above)
*/
async function verifyLagrange(ctx, curContr) {
    const {curve, fd, power, logger} = ctx;
    const {G1, G2, Fr} = curve;
    const sG1 = G1.F.n8*2;
    const sG2 = G2.F.n8*2;
    const N = 2 ** power;

    // The level p of a section starts at its point 2^p - 1
    const nLevelPoints = {12: 4*N - 1, 13: 2*N - 1, 14: 2*N - 1, 15: 2*N - 1};
    const pLagrange = {};
    for (const id of [12, 13, 14, 15]) {
        pLagrange[id] = sectionPos(ctx, id);
        if (ctx.sections[id][0].size < nLevelPoints[id]*(id == 13 ? sG2 : sG1)) {
            if (logger) logger.error(`Phase2 section ${id} does not have all its points`);
            return false;
        }
    }
    const pTauG1 = sectionPos(ctx, 2);
    const pTauG2 = sectionPos(ctx, 3);

    const readLagrange = (id, first, n) => fd.read(n*(id == 13 ? sG2 : sG1), pLagrange[id] + first*(id == 13 ? sG2 : sG1));
    const readTauG1 = async (i) => G1.fromRprLEM(await fd.read(sG1, pTauG1 + i*sG1), 0);

    // 3.1 Links

    // The only Lagrange polynomial of the level 0 is 1
    if (!(G1.eq(G1.g, G1.fromRprLEM(await readLagrange(12, 0, 1), 0))
        && G2.eq(G2.g, G2.fromRprLEM(await readLagrange(13, 0, 1), 0))
        && G1.eq(curContr.alphaG1, G1.fromRprLEM(await readLagrange(14, 0, 1), 0))
        && G1.eq(curContr.betaG1, G1.fromRprLEM(await readLagrange(15, 0, 1), 0)))) {
        return lagrangeError("level 0");
    }

    // Sums of all the levels
    let S1 = G1.zero;
    let S2 = G2.zero;
    let SA = G1.zero;
    let SB = G1.zero;
    let E = G1.zero;

    for (let p=0; p<=power; p++) {
        if (logger) logger.debug(`Verifying phase2 calculated values: level ${p}/${power}`);
        const n = 2 ** p;
        const nTask = pointsPerTask(curve, n);

        let levelS1 = G1.zero;
        let levelE = G1.zero;
        let nDone = 0;

        await runTasks(curve, Math.ceil(n / nTask), 5, async (i) => {
            const first = i*nTask;
            const m = Math.min(nTask, n - first);
            // A level of one point is checked as it is: a random scalar could be zero
            const r = (n == 1) ? Uint8Array.of(1, 0, 0, 0) : misc.getRandomBytes(m*4);

            const reads = [
                readLagrange(12, n - 1 + first, m),
                readLagrange(13, n - 1 + first, m),
                readLagrange(14, n - 1 + first, m),
                readLagrange(15, n - 1 + first, m),
            ];
            if (p < power) reads.push(readLagrange(12, 2*n - 1 + 2*first, 2*m));
            const buffs = await Promise.all(reads);

            const tasks = [
                multiExpTask(curve, "G1", buffs[0], r.slice(), 4),
                multiExpTask(curve, "G2", buffs[1], r.slice(), 4),
                multiExpTask(curve, "G1", buffs[2], r.slice(), 4),
                multiExpTask(curve, "G1", buffs[3], r.slice(), 4),
            ];
            if (p < power) tasks.push(multiExpTask(curve, "G1", buffs[4], interleaveZeros(r), 4));
            return await Promise.all(tasks);
        }, (res) => {
            levelS1 = G1.add(levelS1, res[0]);
            S2 = G2.add(S2, res[1]);
            SA = G1.add(SA, res[2]);
            SB = G1.add(SB, res[3]);
            if (p < power) levelE = G1.add(levelE, res[4]);

            const nBefore = nDone;
            nDone += nTask;
            if ((logger) && (Math.floor(nBefore / POINTS_PER_LOG) != Math.floor(nDone / POINTS_PER_LOG))) {
                logger.debug(`phase2 calculated values: level ${p}: ${nDone}/${n}`);
            }
        });

        if (p < power) {
            // 2*E = (tau^n + 1)*S1
            const tauN1G2 = G2.add(G2.fromRprLEM(await fd.read(sG2, pTauG2 + n*sG2), 0), G2.g);
            if (await sameRatio(curve, levelS1, G1.double(levelE), G2.g, tauN1G2) !== true) return lagrangeError(`tauG1 (levels ${p} and ${p+1})`);
        }

        S1 = G1.add(S1, levelS1);
        E = G1.add(E, levelE);
    }

    if (!checkValidPoints(ctx, "phase2 tauG1", G1, [S1, E])) return false;
    if (!checkValidPoints(ctx, "phase2 tauG2", G2, [S2])) return false;
    if (!checkValidPoints(ctx, "phase2 alphaTauG1", G1, [SA])) return false;
    if (!checkValidPoints(ctx, "phase2 betaTauG1", G1, [SB])) return false;

    if (await sameRatio(curve, G1.g, S1, G2.g, S2) !== true) return lagrangeError("tauG1 and tauG2");
    if (await sameRatio(curve, curContr.alphaG1, SA, G2.g, S2) !== true) return lagrangeError("alphaTauG1");
    if (await sameRatio(curve, S1, SB, G2.g, curContr.betaG2) !== true) return lagrangeError("betaTauG1");

    // 3.2 Anchors
    if (power > Fr.s) throw new Error(`The curve does not have a domain of 2**${power+1} points`);

    // In the domain of a curve whose field has roots of unity only up to 2^power, the level power+1
    // is evaluated in the N-th roots of unity and in the same roots multiplied by the shift
    const topDomains = (power < Fr.s) ? [{n: 2*N, shift: Fr.one, root: Fr.w[power+1]}] : [{n: N, shift: Fr.one, root: Fr.w[power]}, {n: N, shift: Fr.shift, root: Fr.w[power]}];

    let z, zN, z2N1, U, segments, topSegments;
    do {
        z = Fr.random();
        zN = Fr.exp(z, N);
        z2N1 = Fr.exp(z, 2*N - 1);
        U = G2.sub(G2.timesFr(curContr.tauG2, z), G2.g);

        // f(x) = ((z*x)^N - 1) / (z*x - 1)
        segments = [{first: N - 1, n: N, x: z, root: Fr.w[power], c: Fr.sub(zN, Fr.one), t: Fr.zero}];

        // f(x) = ((z*x)^(2N-1) - 1) / (z*x - 1) = ((z*x)^2N - 1) / (z*x - 1) - (z*x)^(2N-1), and x^2N is 1 or shift^2N
        topSegments = [];
        let first = 2*N - 1;
        for (const domain of topDomains) {
            const x = Fr.mul(z, domain.shift);
            topSegments.push({first: first, n: domain.n, x: x, root: domain.root, c: Fr.sub(Fr.exp(x, 2*N), Fr.one), t: Fr.exp(x, 2*N - 1)});
            first += domain.n;
        }
        // z*x is never 1 in the points of the domain if these are not zero
    } while (G2.isZero(U) || segments.concat(topSegments).some((s) => Fr.isZero(s.c)));

    if (logger) logger.debug(`Verifying phase2 calculated values: tauG1 level ${power} against the powers of tau`);
    const V = await lagrangeMultiExp(ctx, pLagrange[12], segments, `level ${power}`);
    if (!checkValidPoints(ctx, `phase2 tauG1 (level ${power})`, G1, [V])) return false;
    // V*(z*tau - 1) = (z*tau)^N - 1
    const tauN = await readTauG1(N);
    if (await sameRatio(curve, V, G1.sub(G1.timesFr(tauN, zN), G1.g), G2.g, U) !== true) return lagrangeError(`tauG1 (level ${power})`);

    if (logger) logger.debug(`Verifying phase2 calculated values: tauG1 level ${power+1} against the powers of tau`);
    const VTop = await lagrangeMultiExp(ctx, pLagrange[12], topSegments, `level ${power+1}`);
    if (!checkValidPoints(ctx, `phase2 tauG1 (level ${power+1})`, G1, [VTop])) return false;
    // VTop*(z*tau - 1) = (z*tau)^(2N-1) - 1, and tau^(2N-1) is tau^(2N-2) of tauG1 with tau of tauG2
    const tauLast = await readTauG1(2*N - 2);
    if (G1.isZero(VTop) || G1.isZero(tauLast)) return lagrangeError(`tauG1 (level ${power+1})`);
    if (await curve.pairingEq(VTop, U, G1.neg(G1.timesFr(tauLast, z2N1)), curContr.tauG2, G1.g, G2.g) !== true) return lagrangeError(`tauG1 (level ${power+1})`);

    return true;

    function lagrangeError(where) {
        if (logger) logger.error(`Phase2 calculation does not match with powers of tau: ${where}`);
        return false;
    }
}

/*
    Multiexp of Lagrange points of tauG1 with the evaluations of a polynomial in their domain.

    Each segment is a range of n points of the section, starting at the point `first`. The scalar of
    its point j is  c/(x*root^j - 1) - t*root^(-j)
*/
async function lagrangeMultiExp(ctx, pSection, segments, name) {
    const {curve, fd, logger} = ctx;
    const {G1, Fr} = curve;
    const sG1 = G1.F.n8*2;

    let V = G1.zero;
    let nDone = 0;
    const nTotal = segments.reduce((acc, s) => acc + s.n, 0);

    for (const s of segments) {
        // The segments and the tasks have a power of two of points
        const nTask = Math.min(pointsPerTask(curve, s.n), s.n);
        const rootInv = Fr.inv(s.root);
        // The constants that the tasks start with
        const buffK = misc.repeatBuffer(Fr.neg(Fr.inv(s.c)), nTask);
        const buffOnes = misc.repeatBuffer(Fr.one, nTask);

        await runTasks(curve, s.n / nTask, 1, async (i) => {
            const j = i*nTask;
            const buffBases = await fd.read(nTask*sG1, pSection + (s.first + j)*sG1);
            return await lagrangeTask(curve, buffBases, buffK, buffOnes, Fr.mul(s.x, Fr.exp(s.root, j)), s.root, Fr.mul(s.t, Fr.exp(rootInv, j)), rootInv);
        }, (res) => {
            V = G1.add(V, res);

            const nBefore = nDone;
            nDone += nTask;
            if ((logger) && (Math.floor(nBefore / POINTS_PER_LOG) != Math.floor(nDone / POINTS_PER_LOG))) {
                logger.debug(`phase2 calculated values: tauG1 ${name}: ${nDone}/${nTotal}`);
            }
        });
    }

    return V;
}

/*
    Task of a thread for a piece of n Lagrange points: calculates the scalars and their multiexp.

    The scalar of the point i is   c/(first*inc^i - 1) - tFirst*tInc^i

    buffK:     n times -1/c
    buffOnes:  n times 1
*/
async function lagrangeTask(curve, buffBases, buffK, buffOnes, first, inc, tFirst, tInc) {
    const {G1, Fr} = curve;
    const n8r = Fr.n8;
    const n = buffBases.byteLength / (G1.F.n8*2);

    const task = [
        {cmd: "ALLOCSET", var: 0, buff: buffBases},
        {cmd: "ALLOCSET", var: 1, buff: buffK},
        {cmd: "ALLOCSET", var: 2, buff: buffK},
        {cmd: "ALLOCSET", var: 3, buff: buffOnes},
        {cmd: "ALLOCSET", var: 4, buff: first},
        {cmd: "ALLOCSET", var: 5, buff: inc},
        {cmd: "ALLOCSET", var: 6, buff: tFirst},
        {cmd: "ALLOCSET", var: 7, buff: tInc},
        {cmd: "ALLOC", var: 8, len: G1.F.n8*3},
        // The batch inverse and the multiexp take memory while they run. It must be the last one that is allocated
        {cmd: "ALLOC", var: 9, len: Math.max(multiExpScratch(G1, n, n8r), (n+1)*n8r)},
        // fftJoin(a, b, w) leaves a + w*b in a and a - w*b in b. Here w = first*inc^i
        // var 2:  -1/c + w/c = (w - 1)/c
        {cmd: "CALL", fnName: "frm_fftJoin", params: [{var: 1}, {var: 2}, {val: n}, {var: 4}, {var: 5}]},
        // var 1:  c/(w - 1)
        {cmd: "CALL", fnName: "frm_batchInverse", params: [{var: 2}, {val: n8r}, {val: n}, {var: 1}, {val: n8r}]},
        // var 3:  c/(w - 1) - tFirst*tInc^i
        {cmd: "CALL", fnName: "frm_fftJoin", params: [{var: 1}, {var: 3}, {val: n}, {var: 6}, {var: 7}]},
        {cmd: "CALL", fnName: "frm_batchFromMontgomery", params: [{var: 3}, {val: n}, {var: 3}]},
        {cmd: "CALL", fnName: "g1m_multiexpAffine", params: [{var: 0}, {var: 3}, {val: n8r}, {val: n}, {var: 8}]},
        {cmd: "GET", out: 0, var: 8, len: G1.F.n8*3}
    ];

    const res = await curve.tm.queueAction(task, transferList(buffBases));

    return res[0];
}

/*
    Task of a thread for a piece of a section of powers:
        R1:      Multiexp of the points with the scalars (32 bits each)
        R2:      With pairs, multiexp of the points that follow them with the same scalars
        hashed:  The nHash first points as they are in a challenge file (uncompressed)
*/
async function powersTask(curve, groupName, buffBases, buffScalars, nHash, pairs) {
    const G = curve[groupName];
    const sG = G.F.n8*2;
    const prefix = groupName.toLowerCase() + "m";
    const n = buffScalars.byteLength / 4;

    const task = [
        {cmd: "ALLOCSET", var: 0, buff: buffBases},
        {cmd: "ALLOCSET", var: 1, buff: buffScalars},
        {cmd: "ALLOC", var: 2, len: G.F.n8*3},
        {cmd: "ALLOC", var: 3, len: G.F.n8*3},
        {cmd: "ALLOC", var: 4, len: nHash*sG},
        // The multiexp takes memory while it runs. It must be the last one that is allocated
        {cmd: "ALLOC", var: 5, len: multiExpScratch(G, n, 4)},
        {cmd: "CALL", fnName: prefix + "_multiexpAffine", params: [{var: 0}, {var: 1}, {val: 4}, {val: n}, {var: 2}]},
    ];
    if (pairs) {
        task.push({cmd: "CALL", fnName: prefix + "_multiexpAffine", params: [{var: 0, offset: sG}, {var: 1}, {val: 4}, {val: n}, {var: 3}]});
    }
    task.push({cmd: "CALL", fnName: prefix + "_batchLEMtoU", params: [{var: 0}, {val: nHash}, {var: 4}]});
    task.push({cmd: "GET", out: 0, var: 2, len: G.F.n8*3});
    task.push({cmd: "GET", out: 1, var: 3, len: G.F.n8*3});
    task.push({cmd: "GET", out: 2, var: 4, len: nHash*sG});

    const res = await curve.tm.queueAction(task, transferList(buffBases, buffScalars));

    return {R1: res[0], R2: res[1], hashed: res[2]};
}

// Task of a thread with the multiexp of some points
async function multiExpTask(curve, groupName, buffBases, buffScalars, sScalar) {
    const G = curve[groupName];
    const n = buffScalars.byteLength / sScalar;

    const task = [
        {cmd: "ALLOCSET", var: 0, buff: buffBases},
        {cmd: "ALLOCSET", var: 1, buff: buffScalars},
        {cmd: "ALLOC", var: 2, len: G.F.n8*3},
        // The multiexp takes memory while it runs. It must be the last one that is allocated
        {cmd: "ALLOC", var: 3, len: multiExpScratch(G, n, sScalar)},
        {cmd: "CALL", fnName: groupName.toLowerCase() + "m_multiexpAffine", params: [{var: 0}, {var: 1}, {val: sScalar}, {val: n}, {var: 2}]},
        {cmd: "GET", out: 0, var: 2, len: G.F.n8*3}
    ];

    const res = await curve.tm.queueAction(task, transferList(buffBases, buffScalars));

    return res[0];
}

/*
    Memory that the multiexp of wasmcurves takes from the free memory of the thread while it runs: a byte
    for each point and window of the scalars, and the table of points of a window. A thread keeps free as
    many bytes as the last ones that it allocated, so allocating this size leaves the room for them.

    The window that the multiexp chooses is not known here. These are the sizes of the extreme ones:
    2 bits for the number of windows, and 17 bits for the table.
*/
function multiExpScratch(G, nPoints, sScalar) {
    return (sScalar*4 + 2)*nPoints + (1 << 17)*G.F.n8*3;
}

// Points of each task for a set of nPoints, so that every thread has one task at least: a power of two
function pointsPerTask(curve, nPoints) {
    let n = MIN_POINTS_PER_TASK;
    while ((n < MAX_POINTS_PER_TASK) && (n*2*curve.tm.concurrency <= nPoints)) n *= 2;
    return n;
}

// The buffers that are given to a thread without a copy. They can not be used after the task is queued
function transferList(...buffs) {
    return buffs.filter((buff) => buff.byteLength > 0).map((buff) => buff.buffer);
}

// Scalars for the multiexp of the even points: r_0, 0, r_1, 0, ...
function interleaveZeros(buffScalars) {
    const r = new Uint32Array(buffScalars.buffer, buffScalars.byteOffset, buffScalars.byteLength / 4);
    const res = new Uint32Array(r.length*2);
    for (let i=0; i<r.length; i++) res[2*i] = r[i];
    return new Uint8Array(res.buffer);
}

/*
    Runs the tasks 0..nTasks-1 and handles their results in order.

    start(i):     Starts the task i and returns the promise of its result
    done(result): Called with the result of each task, in order

    Only some tasks are in flight, so that the memory that they take is limited. They are three tasks
    of a thread for each thread, because the slow cores hold the first ones while the fast ones go on with
    the rest. threadTasks is the number of tasks of a thread that each task starts.
*/
async function runTasks(curve, nTasks, threadTasks, start, done) {
    const maxInFlight = Math.max(Math.ceil(curve.tm.concurrency*3 / threadTasks), 1);
    const inFlight = [];

    try {
        for (let i=0; i<nTasks; i++) {
            if (inFlight.length == maxInFlight) await done(await inFlight.shift());
            const p = start(i);
            // Its error is thrown when its result is awaited
            p.catch(() => {});
            inFlight.push(p);
        }
        while (inFlight.length > 0) await done(await inFlight.shift());
    } finally {
        // After an error, the tasks that are in flight still read the file
        await Promise.allSettled(inFlight);
    }
}

/*
    The pairings do not see the part of a point that is out of the subgroup of order r, and they give no
    guarantee for a point that is out of the curve. The points of the file are not checked one by one:
    the results of their multiexps are, which fail for a point with a part out of the subgroup unless the
    order of that part divides its scalar.
*/
function checkValidPoints(ctx, name, G, points) {
    for (const P of points) {
        if (G.isZero(P)) continue;
        const A = G.toAffine(P);
        if (!G.op1Bool("_inCurveAffine", A) || !G.isZero(G.timesScalar(A, ctx.curve.r))) {
            if (ctx.logger) ctx.logger.error(`${name}: there are points that are not in the curve or in the subgroup of order r`);
            return false;
        }
    }
    return true;
}

// Position in the file of a section that must be there once and, with size, have that number of bytes
function sectionPos(ctx, idSection, size) {
    const {fd, sections} = ctx;
    if (!sections[idSection]) throw new Error(fd.fileName + ": Missing section " + idSection);
    if (sections[idSection].length > 1) throw new Error(fd.fileName + ": Section Duplicated " + idSection);
    if ((typeof size !== "undefined") && (sections[idSection][0].size != size)) {
        throw new Error(`${fd.fileName}: Invalid size of section ${idSection}`);
    }
    return sections[idSection][0].p;
}
