import js from "@eslint/js";
import globals from "globals";

export default [
    {
        // Generated files
        ignores: [
            "build/**",
            "**/node_modules/**",
            "smart_contract_tests/artifacts/**",
            "smart_contract_tests/cache/**",
            "**/*_js/**",
            "tmp/**",
        ],
    },
    js.configs.recommended,
    {
        linterOptions: {
            // As in ESLint 8: a directive that disables a rule that is not enabled is not reported
            reportUnusedDisableDirectives: "off",
        },
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "module",
            globals: {
                ...globals.node,
                ...globals.mocha,
            },
        },
        rules: {
            "indent": [
                "error",
                4
            ],
            "linebreak-style": [
                "error",
                "unix"
            ],
            "quotes": [
                "error",
                "double"
            ],
            "semi": [
                "error",
                "always"
            ],
            // As in ESLint 8: the error of a catch can be left unused
            "no-unused-vars": [
                "error",
                { "caughtErrors": "none" }
            ],
            // As in ESLint 9: this rule was not one of the recommended ones
            "no-useless-assignment": "off",
        }
    },
];
