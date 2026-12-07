pragma circom 2.1.0;

// A circuit without public signals (bn128)
template NoPublic(n) {
    signal input a;
    signal input b;

    signal int[n];

    int[0] <== a * a + b;
    for (var i = 1; i < n; i++) {
        int[i] <== int[i-1] * int[i-1] + b + 1;
    }
}

component main = NoPublic(10);
