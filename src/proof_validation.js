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

// The verifiers only accept one representation of each value of a proof and of each public
// signal. Otherwise there would be different proofs, or different public signals, that are
// the same for the verifier (aliases):
//
//   - An element of a field must be reduced: an integer in the range [0, field size).
//     A value plus the field size is the same element of the field.
//
//   - A point must be given in affine coordinates ([x, y, 1]) with reduced coordinates, or be
//     the point at infinity ([0, 1, 0]). The same point has many projective coordinates.
//
//   - A point must be in the curve and in the subgroup of order r. A point of the curve that
//     is not in that subgroup can pair as a point of the subgroup does.
//
// The functions of this file check the values as they are received, before they are
// converted to elements of the field or to points, as the conversion reduces them.

function toInteger(value) {
    if (typeof value === "bigint") return value;
    if ((typeof value === "number") && Number.isSafeInteger(value)) return Scalar.e(value);
    return null;
}

// True if value is a reduced element of a field of the given size
export function isReduced(value, fieldSize) {
    const v = toInteger(value);
    return (v !== null) && Scalar.geq(v, 0) && Scalar.lt(v, fieldSize);
}

// True if value is a reduced element of the scalar field of the curve
export function isValidScalar(curve, value) {
    return isReduced(value, curve.r);
}

// True if all the values are reduced elements of the scalar field of the curve
export function areValidScalars(curve, values) {
    if (!Array.isArray(values)) return false;
    for (let i = 0; i < values.length; i++) {
        if (!isValidScalar(curve, values[i])) return false;
    }
    return true;
}

// True if P is the representation that the verifiers accept of a point of the group G
// (curve.G1 or curve.G2): [x, y, 1], or [0, 1, 0] for the point at infinity.
// The coordinates of a point of G2 have two coefficients: [[x0, x1], [y0, y1], [1, 0]]
export function isValidPoint(curve, G, P) {
    if (!Array.isArray(P) || P.length != 3) return false;

    const nCoefs = (G === curve.G2) ? 2 : 1;

    const coordinates = [];
    for (let i = 0; i < 3; i++) {
        const coefs = (nCoefs == 1) ? [P[i]] : P[i];
        if (!Array.isArray(coefs) || coefs.length != nCoefs) return false;
        for (let j = 0; j < nCoefs; j++) {
            if (!isReduced(coefs[j], curve.q)) return false;
        }
        coordinates.push(coefs.map(toInteger));
    }

    const isZero = (coefs) => coefs.every((c) => Scalar.isZero(c));
    const isOne = (coefs) => Scalar.eq(coefs[0], 1) && isZero(coefs.slice(1));

    const [x, y, z] = coordinates;

    // The point at infinity
    if (isZero(z)) return isZero(x) && isOne(y);

    if (!isOne(z)) return false;

    const point = G.fromObject(P);

    if (!G.isValid(point)) return false;

    return G.isZero(G.timesScalar(point, curve.r));
}
