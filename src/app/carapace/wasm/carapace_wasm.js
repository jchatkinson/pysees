/* @ts-self-types="./carapace_wasm.d.ts" */

/**
 * Opaque handle to a persistent uniaxial material probe (`material_probe`).
 * Material state persists across `applyStrain` calls; cancel between points
 * by simply not calling it again.
 */
export class WasmMaterialProbe {
    static __wrap(ptr) {
        const obj = Object.create(WasmMaterialProbe.prototype);
        obj.__wbg_ptr = ptr;
        WasmMaterialProbeFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmMaterialProbeFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmmaterialprobe_free(ptr, 0);
    }
    /**
     * Imposes the strain and returns `{ strain, stress }`; rejects with a
     * `{ kind, ... }` `MaterialProbeError`.
     * @param {number} target
     * @returns {MaterialProbeResponse}
     */
    applyStrain(target) {
        const ret = wasm.wasmmaterialprobe_applyStrain(this.__wbg_ptr, target);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    reset() {
        const ret = wasm.wasmmaterialprobe_reset(this.__wbg_ptr);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
}
if (Symbol.dispose) WasmMaterialProbe.prototype[Symbol.dispose] = WasmMaterialProbe.prototype.free;

/**
 * Opaque handle to a fiber-section probe (`section_probe`). Evaluation is stateless: nothing here commits
 * material history, so the same strain state always returns the same resultants.
 */
export class WasmSectionProbe {
    static __wrap(ptr) {
        const obj = Object.create(WasmSectionProbe.prototype);
        obj.__wbg_ptr = ptr;
        WasmSectionProbeFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmSectionProbeFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmsectionprobe_free(ptr, 0);
    }
    /**
     * Maximum compressive and tensile axial force over uniform strain in `[-maxStrain, maxStrain]`.
     * @param {number} max_strain
     * @returns {AxialExtremes}
     */
    axialExtremes(max_strain) {
        const ret = wasm.wasmsectionprobe_axialExtremes(this.__wbg_ptr, max_strain);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * `buildGrid` that also returns the `sampleStates` rows of the same states, from one sweep over the fibers.
     * @param {Float64Array} angles
     * @param {Float64Array} profiles
     * @param {Factoring | null} [factoring]
     * @returns {Float64Array}
     */
    buildGridSampled(angles, profiles, factoring) {
        const ptr0 = passArrayF64ToWasm0(angles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(profiles, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsectionprobe_buildGridSampled(this.__wbg_ptr, ptr0, len0, ptr1, len1, isLikeNone(factoring) ? 0 : addToExternrefTable0(factoring));
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v3;
    }
    /**
     * Samples the PMM boundary for `solveIsolines`; returns the number of sampled states.
     * @param {Float64Array} angles
     * @param {Float64Array} profiles
     * @param {Factoring | null} [factoring]
     * @returns {number}
     */
    buildGrid(angles, profiles, factoring) {
        const ptr0 = passArrayF64ToWasm0(angles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(profiles, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsectionprobe_buildGrid(this.__wbg_ptr, ptr0, len0, ptr1, len1, isLikeNone(factoring) ? 0 : addToExternrefTable0(factoring));
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return ret[0] >>> 0;
    }
    /**
     * `(eps0, kz, ky)` triples in, `(n, mz, my)` triples out; with `withGroups` each state also returns the
     * per-group `(n, mz, my)` after the total.
     * @param {Float64Array} states
     * @param {boolean} with_groups
     * @returns {Float64Array}
     */
    evaluateBatch(states, with_groups) {
        const ptr0 = passArrayF64ToWasm0(states, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsectionprobe_evaluateBatch(this.__wbg_ptr, ptr0, len0, with_groups);
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * `{ n, mz, my, m2, m3 }` at `(eps0, kz, ky)`; strain is `eps0 - y kz + z ky`.
     * @param {number} eps0
     * @param {number} kz
     * @param {number} ky
     * @returns {SectionResponse}
     */
    evaluate(eps0, kz, ky) {
        const ret = wasm.wasmsectionprobe_evaluate(this.__wbg_ptr, eps0, kz, ky);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * @returns {number}
     */
    fiberCount() {
        const ret = wasm.wasmsectionprobe_fiberCount(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * `[strain, stress]` for every fiber, flattened.
     * @param {number} eps0
     * @param {number} kz
     * @param {number} ky
     * @returns {Float64Array}
     */
    fiberResponses(eps0, kz, ky) {
        const ret = wasm.wasmsectionprobe_fiberResponses(this.__wbg_ptr, eps0, kz, ky);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * `[min, max]` axial force over the sampled grid, or empty before `buildGrid`.
     * @param {boolean} factored
     * @returns {Float64Array}
     */
    gridAxialRange(factored) {
        const ret = wasm.wasmsectionprobe_gridAxialRange(this.__wbg_ptr, factored);
        var v1 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v1;
    }
    /**
     * @returns {number}
     */
    groupCount() {
        const ret = wasm.wasmsectionprobe_groupCount(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Stress of probe material `index` at each strain.
     * @param {number} index
     * @param {Float64Array} strains
     * @returns {Float64Array}
     */
    materialStress(index, strains) {
        const ptr0 = passArrayF64ToWasm0(strains, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsectionprobe_materialStress(this.__wbg_ptr, index, ptr0, len0);
        var v2 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v2;
    }
    /**
     * @param {MomentCurvatureRequest} request
     * @returns {MomentCurvatureResult}
     */
    momentCurvature(request) {
        const ret = wasm.wasmsectionprobe_momentCurvature(this.__wbg_ptr, request);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * `(eps0, kz, ky)` for every (angle, profile) pair, angles outermost; `profiles` is `(et, eb)` pairs.
     * @param {Float64Array} angles
     * @param {Float64Array} profiles
     * @returns {Float64Array}
     */
    profileStates(angles, profiles) {
        const ptr0 = passArrayF64ToWasm0(angles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(profiles, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsectionprobe_profileStates(this.__wbg_ptr, ptr0, len0, ptr1, len1);
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v3;
    }
    /**
     * Every (angle, profile) state, angles outermost, as rows of `STATE_STRIDE` (11) numbers: nominal
     * `n, m2, m3`, factored `n, m2, m3`, `phi`, `epsT`, `c` (NaN where undefined), and the profile's `et, eb`.
     * @param {Float64Array} angles
     * @param {Float64Array} profiles
     * @param {Factoring | null} [factoring]
     * @returns {Float64Array}
     */
    sampleStates(angles, profiles, factoring) {
        const ptr0 = passArrayF64ToWasm0(angles, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ptr1 = passArrayF64ToWasm0(profiles, wasm.__wbindgen_malloc);
        const len1 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsectionprobe_sampleStates(this.__wbg_ptr, ptr0, len0, ptr1, len1, isLikeNone(factoring) ? 0 : addToExternrefTable0(factoring));
        if (ret[3]) {
            throw takeFromExternrefTable0(ret[2]);
        }
        var v3 = getArrayF64FromWasm0(ret[0], ret[1]).slice();
        wasm.__wbindgen_free(ret[0], ret[1] * 8, 8);
        return v3;
    }
    /**
     * @param {IsolineRequest} request
     * @returns {IsolineResult}
     */
    solveIsolines(request) {
        const ret = wasm.wasmsectionprobe_solveIsolines(this.__wbg_ptr, request);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * The state of strain profile `(et, eb)` whose moment lies along `alpha`, or null if none does. The point's
     * indices are zero.
     * @param {number} et
     * @param {number} eb
     * @param {number} alpha
     * @param {Factoring | null} [factoring]
     * @returns {IsolinePoint | undefined}
     */
    solveProfile(et, eb, alpha, factoring) {
        const ret = wasm.wasmsectionprobe_solveProfile(this.__wbg_ptr, et, eb, alpha, isLikeNone(factoring) ? 0 : addToExternrefTable0(factoring));
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
}
if (Symbol.dispose) WasmSectionProbe.prototype[Symbol.dispose] = WasmSectionProbe.prototype.free;

/**
 * Opaque handle to a decoded, steppable analysis session — the `Session`
 * enum itself can't cross the boundary directly, since `wasm_bindgen`
 * requires an exported type to be a plain struct.
 */
export class WasmSession {
    static __wrap(ptr) {
        const obj = Object.create(WasmSession.prototype);
        obj.__wbg_ptr = ptr;
        WasmSessionFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmSessionFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmsession_free(ptr, 0);
    }
    /**
     * See `input_v1::Session::advance`. Returns a `{ done, stageComplete, stepsTaken,
     * loadFactor, error, recorderSamples, bulkBatches, ... }` object. `recorderSamples` holds only the
     * scalar samples this call produced (results-storage-indexeddb.md's `recorderBatch`es, packed into one
     * object of typed arrays), not the whole run's history. There is no separate "samples so far"
     * accessor: a caller that needs the full history accumulates them itself. `recorderSamples`' arrays
     * and each of `bulkBatches`' `progress` and `values` are typed arrays, each on its own buffer, so a
     * worker can transfer them to the main thread without a copy. One JS object per call, whatever the
     * recorder count: an object (or array) per recorder or per sample costs more than the analysis with
     * tens of thousands of recorders.
     * @param {number} step_budget
     * @returns {StepOutcome}
     */
    advance(step_budget) {
        const ret = wasm.wasmsession_advance(this.__wbg_ptr, step_budget);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Writes this run's results to a results store through `sink` from here on (`docs/results-store.md`): call it before
     * the first `advance`. `advance` then returns no recorder samples. Returns the store's manifest (its channels and
     * stages).
     * @param {StoreSink} sink
     * @param {StoreConfig} config
     * @returns {any}
     */
    attachStore(sink, config) {
        const ret = wasm.wasmsession_attachStore(this.__wbg_ptr, sink, config);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * Makes recent samples, the step table and the running summary readable (call every second or two).
     */
    checkpointStore() {
        const ret = wasm.wasmsession_checkpointStore(this.__wbg_ptr);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * The `AnalysisSequence` stage id `advance` is currently in (or, once
     * done, whichever stage stopped it) — `undefined` once every stage has
     * completed.
     * @returns {string | undefined}
     */
    currentStageId() {
        const ret = wasm.wasmsession_currentStageId(this.__wbg_ptr);
        let v1;
        if (ret[0] !== 0) {
            v1 = getStringFromWasm0(ret[0], ret[1]);
            wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
        }
        return v1;
    }
    /**
     * Ends the store: writes the modal results, the status (`complete`, `failed`, `cancelled`) and an error, flushes.
     * @param {string} status
     * @param {any} error
     */
    finishStore(status, error) {
        const ptr0 = passStringToWasm0(status, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmsession_finishStore(this.__wbg_ptr, ptr0, len0, error);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Frequencies, mode shapes and participation of every `Modal` stage finished so far
     * (`{ stages: ModalStageResult[] }`); empty until a modal stage completes. Read it after
     * `advance` reports `done`, or whenever a stage has completed.
     * @returns {ModalResultsReport}
     */
    modalResults() {
        const ret = wasm.wasmsession_modalResults(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * What decoding resolved: the embedded-bar segment table and each bar group's TCM/POM
     * routing and crack spacing (`{ embeddedBars: EmbeddedBarGroup[] }`). Available right after
     * `decodeInput`; empty when the model has no `embeddedBars`.
     * @returns {ModelOutput}
     */
    modelOutput() {
        const ret = wasm.wasmsession_modelOutput(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
    /**
     * The progress record now (`docs/results-store.md` § Progress), with the store's counts when one is attached.
     * Iteration mean/max, factorizations, cutbacks and the step rate are since the last call: call it as often as the
     * progress shown is refreshed.
     * @returns {any}
     */
    progress() {
        const ret = wasm.wasmsession_progress(this.__wbg_ptr);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        return takeFromExternrefTable0(ret[0]);
    }
}
if (Symbol.dispose) WasmSession.prototype[Symbol.dispose] = WasmSession.prototype.free;

/**
 * Checks a joist floor as decoding would (see `JoistFloorCheck::check`): `undefined` when it builds, else the reason.
 * @param {JoistFloorCheck} input
 * @returns {string | undefined}
 */
export function checkJoistFloor(input) {
    const ret = wasm.checkJoistFloor(input);
    if (ret[3]) {
        throw takeFromExternrefTable0(ret[2]);
    }
    let v1;
    if (ret[0] !== 0) {
        v1 = getStringFromWasm0(ret[0], ret[1]);
        wasm.__wbindgen_free(ret[0], ret[1] * 1, 1);
    }
    return v1;
}

/**
 * @param {MaterialProbeConfig} config
 * @returns {WasmMaterialProbe}
 */
export function createMaterialProbe(config) {
    const ret = wasm.createMaterialProbe(config);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return WasmMaterialProbe.__wrap(ret[0]);
}

/**
 * @param {SectionProbeConfig} config
 * @returns {WasmSectionProbe}
 */
export function createSectionProbe(config) {
    const ret = wasm.createSectionProbe(config);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return WasmSectionProbe.__wrap(ret[0]);
}

/**
 * Decodes a `CarapaceInputV1`-shaped JS value (see `input_v1`'s table
 * doc comments for the exact field names — `#[serde(rename_all =
 * "camelCase")]` throughout) into a steppable [`WasmSession`]. Rejects
 * with a `{ kind: "...", ... }`-shaped JS error object on any
 * [`input_v1::DecodeError`], the same tagged shape a Rust caller would
 * match on.
 * @param {CarapaceInputV1} value
 * @returns {WasmSession}
 */
export function decodeInput(value) {
    const ret = wasm.decodeInput(value);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return WasmSession.__wrap(ret[0]);
}

/**
 * Expands a `BuildingSpec` into an ordinary `CarapaceInputV1` (without a sequence) and the index map of what was
 * generated (`{ input, map }`, see `building::expand` and `docs/building.md`). `up` is `"y"` (plan x-z, the
 * default convention) or `"z"` (plan x-y, elevations along +Z). Rejects with `{ kind: "invalidBuilding", reason }`.
 * @param {BuildingSpec} spec
 * @param {UpAxis} up
 * @returns {Expansion}
 */
export function expandBuilding(spec, up) {
    const ret = wasm.expandBuilding(spec, up);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * A joist floor's joists as the element frames them (see `JoistFloorCheck::framing`): per piece, its chains' stations, what each
 * bears on and each segment's load per unit pressure, for writing the joists out as beams. Errors as `checkJoistFloor` reports them.
 * @param {JoistFloorCheck} input
 * @returns {JoistFraming}
 */
export function joistFloorFraming(input) {
    const ret = wasm.joistFloorFraming(input);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * A joist floor's load on rigid supports per unit pressure, by support line and node (see `JoistFloorCheck::takedown`); the floor's
 * `standing` and `joists` are ignored. Errors as `checkJoistFloor` reports them.
 * @param {JoistFloorCheck} input
 * @returns {JoistTakedown}
 */
export function joistFloorTakedown(input) {
    const ret = wasm.joistFloorTakedown(input);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * A joist floor's joist lines (see `JoistFloorSpec::joist_lines`), for placing walls that stand on it; an invalid floor
 * throws `{ kind: "invalidJoistFloor", reason }`.
 * @param {JoistFloorSpec} spec
 * @returns {JoistLinesSpec}
 */
export function joistLines(spec) {
    const ret = wasm.joistLines(spec);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * Meshes area objects into shells and divides members (see `carapace_areamesh::mesh_areas`). Problems with single
 * areas come back in `problems`; input that cannot be read (a bad index or number) throws
 * `{ kind: "invalidAreaMesh", reason }`.
 * @param {AreaMeshInput} input
 * @returns {AreaMeshOutput}
 */
export function meshAreas(input) {
    const ret = wasm.meshAreas(input);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * The results store's file names, in the order a `StoreSink` receives them as numbers.
 * @returns {string[]}
 */
export function storeFiles() {
    const ret = wasm.storeFiles();
    var v1 = getArrayJsValueFromWasm0(ret[0], ret[1]);
    wasm.__wbindgen_free(ret[0], ret[1] * 4, 4);
    return v1;
}

/**
 * Re-meshes shells (see `carapace_areamesh::subdivide_shells`); input that cannot be read throws
 * `{ kind: "invalidShellMesh", reason }`.
 * @param {ShellMeshInput} input
 * @returns {ShellMeshOutput}
 */
export function subdivideShells(input) {
    const ret = wasm.subdivideShells(input);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}

/**
 * Triangulate a planar straight-line graph. See the `TriangulateInput`/`TriangulateOptions`/`TriangulateOutput`
 * TypeScript definitions. Throws an `Error` whose `detail` is the tagged `MeshError` (`{ kind, ... }`) when the
 * input is invalid or meshing fails.
 * @param {any} input
 * @param {any} options
 * @returns {any}
 */
export function triangulate(input, options) {
    const ret = wasm.triangulate(input, options);
    if (ret[2]) {
        throw takeFromExternrefTable0(ret[1]);
    }
    return takeFromExternrefTable0(ret[0]);
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg_Error_67e7344beaa85059: function(arg0, arg1) {
            const ret = Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_Number_c54e7112a3fa7e3e: function(arg0) {
            const ret = Number(arg0);
            return ret;
        },
        __wbg_String_8564e559799eccda: function(arg0, arg1) {
            const ret = String(arg1);
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_bigint_get_as_i64_b482365c149396c8: function(arg0, arg1) {
            const v = arg1;
            const ret = typeof(v) === 'bigint' ? v : undefined;
            getDataViewMemory0().setBigInt64(arg0 + 8 * 1, isLikeNone(ret) ? BigInt(0) : ret, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
        },
        __wbg___wbindgen_boolean_get_7a12af2b3f899c5a: function(arg0) {
            const v = arg0;
            const ret = typeof(v) === 'boolean' ? v : undefined;
            return isLikeNone(ret) ? 0xFFFFFF : ret ? 1 : 0;
        },
        __wbg___wbindgen_debug_string_0e68cf47c9cbd9b0: function(arg0, arg1) {
            const ret = debugString(arg1);
            const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            const len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_in_50072d4d6e45c193: function(arg0, arg1) {
            const ret = arg0 in arg1;
            return ret;
        },
        __wbg___wbindgen_is_bigint_60fc0336cb14f5d7: function(arg0) {
            const ret = typeof(arg0) === 'bigint';
            return ret;
        },
        __wbg___wbindgen_is_function_fcda5e3902d732fe: function(arg0) {
            const ret = typeof(arg0) === 'function';
            return ret;
        },
        __wbg___wbindgen_is_null_5160b3e381865372: function(arg0) {
            const ret = arg0 === null;
            return ret;
        },
        __wbg___wbindgen_is_object_edb6b15aa3afe12e: function(arg0) {
            const val = arg0;
            const ret = typeof(val) === 'object' && val !== null;
            return ret;
        },
        __wbg___wbindgen_is_string_c4f7cb494a2a21f1: function(arg0) {
            const ret = typeof(arg0) === 'string';
            return ret;
        },
        __wbg___wbindgen_is_undefined_8c687d0b90d5b524: function(arg0) {
            const ret = arg0 === undefined;
            return ret;
        },
        __wbg___wbindgen_jsval_eq_9fdcd3c0a860dd3b: function(arg0, arg1) {
            const ret = arg0 === arg1;
            return ret;
        },
        __wbg___wbindgen_jsval_loose_eq_3c30021c243b64cd: function(arg0, arg1) {
            const ret = arg0 == arg1;
            return ret;
        },
        __wbg___wbindgen_number_get_1dc732b810cb937c: function(arg0, arg1) {
            const obj = arg1;
            const ret = typeof(obj) === 'number' ? obj : undefined;
            getDataViewMemory0().setFloat64(arg0 + 8 * 1, isLikeNone(ret) ? 0 : ret, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
        },
        __wbg___wbindgen_string_get_92ab86bb19cbc12f: function(arg0, arg1) {
            const obj = arg1;
            const ret = typeof(obj) === 'string' ? obj : undefined;
            var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
            var len1 = WASM_VECTOR_LEN;
            getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
            getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
        },
        __wbg___wbindgen_throw_5d9e815e6fdf150f: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbg_call_269c5566fbede3eb: function() { return handleError(function (arg0, arg1) {
            const ret = arg0.call(arg1);
            return ret;
        }, arguments); },
        __wbg_deleteProperty_a40aedf449952ca0: function() { return handleError(function (arg0, arg1) {
            const ret = Reflect.deleteProperty(arg0, arg1);
            return ret;
        }, arguments); },
        __wbg_done_cffed884d87aa22e: function(arg0) {
            const ret = arg0.done;
            return ret;
        },
        __wbg_entries_972a87586902cf87: function(arg0) {
            const ret = Object.entries(arg0);
            return ret;
        },
        __wbg_flush_2770cb41a6d5d0f9: function() { return handleError(function (arg0) {
            arg0.flush();
        }, arguments); },
        __wbg_get_6cf5a4d4d8ad3c5a: function() { return handleError(function (arg0, arg1) {
            const ret = Reflect.get(arg0, arg1);
            return ret;
        }, arguments); },
        __wbg_get_989d0a1309644f2b: function() { return handleError(function (arg0, arg1) {
            const ret = Reflect.get(arg0, arg1);
            return ret;
        }, arguments); },
        __wbg_get_b1f0ab13c737f856: function(arg0, arg1) {
            const ret = arg0[arg1 >>> 0];
            return ret;
        },
        __wbg_get_unchecked_363572bdd397d473: function(arg0, arg1) {
            const ret = arg0[arg1 >>> 0];
            return ret;
        },
        __wbg_get_with_ref_key_6412cf3094599694: function(arg0, arg1) {
            const ret = arg0[arg1];
            return ret;
        },
        __wbg_instanceof_ArrayBuffer_d4ff01f8247925ae: function(arg0) {
            let result;
            try {
                result = arg0 instanceof ArrayBuffer;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        },
        __wbg_instanceof_Map_1ff6a2b54c899f0d: function(arg0) {
            let result;
            try {
                result = arg0 instanceof Map;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        },
        __wbg_instanceof_Uint8Array_598adc0fef426aa8: function(arg0) {
            let result;
            try {
                result = arg0 instanceof Uint8Array;
            } catch (_) {
                result = false;
            }
            const ret = result;
            return ret;
        },
        __wbg_isArray_5674713bb7b79043: function(arg0) {
            const ret = Array.isArray(arg0);
            return ret;
        },
        __wbg_isSafeInteger_8f51c743827d1ec5: function(arg0) {
            const ret = Number.isSafeInteger(arg0);
            return ret;
        },
        __wbg_iterator_22ddeb808cf55a6f: function() {
            const ret = Symbol.iterator;
            return ret;
        },
        __wbg_keys_6efc298980178da1: function(arg0) {
            const ret = Object.keys(arg0);
            return ret;
        },
        __wbg_length_31bdaf014f5fbde2: function(arg0) {
            const ret = arg0.length;
            return ret;
        },
        __wbg_length_4e1adc0d42e23620: function(arg0) {
            const ret = arg0.length;
            return ret;
        },
        __wbg_length_598aff98d0c65a59: function(arg0) {
            const ret = arg0.length;
            return ret;
        },
        __wbg_message_1cbc5bc03dcf1dee: function(arg0) {
            const ret = arg0.message;
            return ret;
        },
        __wbg_new_1da3429bc3c4541c: function(arg0) {
            const ret = new Uint8Array(arg0);
            return ret;
        },
        __wbg_new_2c9d94cfe8b14283: function(arg0) {
            const ret = new Float64Array(arg0);
            return ret;
        },
        __wbg_new_8d36e20aa758e411: function() {
            const ret = new Map();
            return ret;
        },
        __wbg_new_a32a1ab6c6655abe: function(arg0, arg1) {
            const ret = new Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_new_bebc3f4757acf305: function() {
            const ret = new Object();
            return ret;
        },
        __wbg_new_ffa92086ea89f79c: function() {
            const ret = new Array();
            return ret;
        },
        __wbg_new_from_slice_3b4c7f1456059f80: function(arg0, arg1) {
            const ret = new Float64Array(getArrayF64FromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_new_from_slice_a500ec81601be48f: function(arg0, arg1) {
            const ret = new Uint32Array(getArrayU32FromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_new_from_slice_ced81ae1cc9810d0: function(arg0, arg1) {
            const ret = new Int32Array(getArrayI32FromWasm0(arg0, arg1));
            return ret;
        },
        __wbg_next_95053e306b1c3aed: function(arg0) {
            const ret = arg0.next;
            return ret;
        },
        __wbg_next_f31ecb8646d2c605: function() { return handleError(function (arg0) {
            const ret = arg0.next();
            return ret;
        }, arguments); },
        __wbg_now_d1fb6650485d7f3e: function() {
            const ret = Date.now();
            return ret;
        },
        __wbg_prototypesetcall_5c62be9626638df9: function(arg0, arg1, arg2) {
            Float64Array.prototype.set.call(getArrayF64FromWasm0(arg0, arg1), arg2);
        },
        __wbg_prototypesetcall_ae9f5e7459250748: function(arg0, arg1, arg2) {
            Uint8Array.prototype.set.call(getArrayU8FromWasm0(arg0, arg1), arg2);
        },
        __wbg_push_bfdf956ba476f65b: function(arg0, arg1) {
            const ret = arg0.push(arg1);
            return ret;
        },
        __wbg_replace_eef26d775eef100d: function() { return handleError(function (arg0, arg1, arg2, arg3) {
            arg0.replace(arg1 >>> 0, getArrayU8FromWasm0(arg2, arg3));
        }, arguments); },
        __wbg_set_13d25b81ab403f5e: function(arg0, arg1, arg2) {
            arg0[arg1 >>> 0] = arg2;
        },
        __wbg_set_6be42768c690e380: function(arg0, arg1, arg2) {
            arg0[arg1] = arg2;
        },
        __wbg_set_a377297433dfea63: function() { return handleError(function (arg0, arg1, arg2) {
            const ret = Reflect.set(arg0, arg1, arg2);
            return ret;
        }, arguments); },
        __wbg_set_bf6dde4923b9b059: function(arg0, arg1, arg2) {
            const ret = arg0.set(arg1, arg2);
            return ret;
        },
        __wbg_value_c227f843d21da141: function(arg0) {
            const ret = arg0.value;
            return ret;
        },
        __wbg_write_8205e01a65576d43: function() { return handleError(function (arg0, arg1, arg2, arg3, arg4) {
            arg0.write(arg1 >>> 0, arg2, getArrayU8FromWasm0(arg3, arg4));
        }, arguments); },
        __wbindgen_generic_0000000000000001: function(arg0) {
            // Cast intrinsic for `F64 -> Externref`.
            const ret = arg0;
            return ret;
        },
        __wbindgen_generic_0000000000000002: function(arg0) {
            // Cast intrinsic for `I64 -> Externref`.
            const ret = arg0;
            return ret;
        },
        __wbindgen_generic_0000000000000003: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_generic_0000000000000004: function(arg0) {
            // Cast intrinsic for `U64 -> Externref`.
            const ret = BigInt.asUintN(64, arg0);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            const offset = table.grow(4);
            table.set(0, undefined);
            table.set(offset + 0, undefined);
            table.set(offset + 1, null);
            table.set(offset + 2, true);
            table.set(offset + 3, false);
        },
    };
    return {
        __proto__: null,
        "./carapace_wasm_bg.js": import0,
    };
}

const WasmMaterialProbeFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmmaterialprobe_free(ptr, 1));
const WasmSectionProbeFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmsectionprobe_free(ptr, 1));
const WasmSessionFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmsession_free(ptr, 1));

function addToExternrefTable0(obj) {
    const idx = wasm.__externref_table_alloc();
    wasm.__wbindgen_externrefs.set(idx, obj);
    return idx;
}

function debugString(val) {
    // primitive types
    const type = typeof val;
    if (type == 'number' || type == 'boolean' || val == null) {
        return  `${val}`;
    }
    if (type == 'string') {
        return `"${val}"`;
    }
    if (type == 'symbol') {
        const description = val.description;
        if (description == null) {
            return 'Symbol';
        } else {
            return `Symbol(${description})`;
        }
    }
    if (type == 'function') {
        const name = val.name;
        if (typeof name == 'string' && name.length > 0) {
            return `Function(${name})`;
        } else {
            return 'Function';
        }
    }
    // objects
    if (Array.isArray(val)) {
        const length = val.length;
        let debug = '[';
        if (length > 0) {
            debug += debugString(val[0]);
        }
        for(let i = 1; i < length; i++) {
            debug += ', ' + debugString(val[i]);
        }
        debug += ']';
        return debug;
    }
    // Test for built-in
    const builtInMatches = /\[object ([^\]]+)\]/.exec(toString.call(val));
    let className;
    if (builtInMatches && builtInMatches.length > 1) {
        className = builtInMatches[1];
    } else {
        // Failed to match the standard '[object ClassName]'
        return toString.call(val);
    }
    if (className == 'Object') {
        // we're a user defined class or Object
        // JSON.stringify avoids problems with cycles, and is generally much
        // easier than looping through ownProperties of `val`.
        try {
            return 'Object(' + JSON.stringify(val) + ')';
        } catch (_) {
            return 'Object';
        }
    }
    // errors
    if (val instanceof Error) {
        return `${val.name}: ${val.message}\n${val.stack}`;
    }
    // TODO we could test for more things here, like `Set`s and `Map`s.
    return className;
}

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayI32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getInt32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayJsValueFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    const mem = getDataViewMemory0();
    const result = [];
    for (let i = ptr; i < ptr + 4 * len; i += 4) {
        result.push(wasm.__wbindgen_externrefs.get(mem.getUint32(i, true)));
    }
    wasm.__externref_drop_slice(ptr, len);
    return result;
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

let cachedInt32ArrayMemory0 = null;
function getInt32ArrayMemory0() {
    if (cachedInt32ArrayMemory0 === null || cachedInt32ArrayMemory0.byteLength === 0) {
        cachedInt32ArrayMemory0 = new Int32Array(wasm.memory.buffer);
    }
    return cachedInt32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    return decodeText(ptr >>> 0, len);
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function handleError(f, args) {
    try {
        return f.apply(this, args);
    } catch (e) {
        const idx = addToExternrefTable0(e);
        wasm.__wbindgen_exn_store(idx);
    }
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(ptr, len) {
    numBytesDecoded += len;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
        cachedTextDecoder.decode();
        numBytesDecoded = len;
    }
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedInt32ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('carapace_wasm_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
