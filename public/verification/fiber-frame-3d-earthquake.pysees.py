import openseespy.opensees as ops

# @pysees project {"ndf":6,"ndm":3,"nextIds":{"beamIntegration":3,"element":17,"geomTransf":4,"material":2,"misc":1,"mpConstraint":1,"node":13,"pattern":5,"region":1,"section":3,"timeSeries":4},"version":1}
# @pysees layout {"gridlines":[],"levels":[],"nextGridlineId":1,"nextLevelId":1}
# @pysees report {"activeSavedPlotId":null,"nextSavedPlotId":1,"savedPlots":[]}
# @pysees display {"hiddenLoadPatterns":[],"numberFormat":{"digits":5,"labelDigits":3},"plotView":{"maximized":false,"nextSeriesId":1,"open":false,"pos":null,"series":[],"sharedX":true,"showEditor":true,"showStageTicks":true,"showStepMarker":true,"size":{"h":380,"w":520},"x":{"type":"step"}},"resultsView":{"contour":"Mx","contourDeformed":true,"contourLines":false,"fillDiagrams":true,"fps":5,"loop":true,"modeSpeed":0.5,"scales":{"axial":null,"deformed":null,"mode":null,"moment":null,"momentY":null,"shear":null,"shearZ":null,"torsion":null},"showEdges":true,"showReactions":false,"showUndeformed":true,"showValues":false,"smooth":true,"type":"none","wallReactions":true},"unitPrefs":{},"viewSettings":{}}
ops.wipe()
ops.model('basic', '-ndm', 3, '-ndf', 6)
ops.node(1, 0, 0, 0)
ops.node(2, 6, 0, 0)
ops.node(3, 0, 5, 0)
ops.node(4, 6, 5, 0)
ops.node(5, 0, 0, 3.5)
ops.node(6, 6, 0, 3.5)
ops.node(7, 0, 5, 3.5)
ops.node(8, 6, 5, 3.5)
ops.node(9, 0, 0, 7)
ops.node(10, 6, 0, 7)
ops.node(11, 0, 5, 7)
ops.node(12, 6, 5, 7)
ops.mass(5, 8000, 8000, 8000, 0, 0, 0)
ops.mass(6, 8000, 8000, 8000, 0, 0, 0)
ops.mass(7, 8000, 8000, 8000, 0, 0, 0)
ops.mass(8, 8000, 8000, 8000, 0, 0, 0)
ops.mass(9, 8000, 8000, 8000, 0, 0, 0)
ops.mass(10, 8000, 8000, 8000, 0, 0, 0)
ops.mass(11, 8000, 8000, 8000, 0, 0, 0)
ops.mass(12, 8000, 8000, 8000, 0, 0, 0)
ops.uniaxialMaterial('Steel02', 1, 350000000, 200000000000, 0.01, 18, 0.925, 0.15, 0, 1, 0, 1)
ops.section('Fiber', 1, '-GJ', 27000000)
ops.patch('rect', 1, 2, 8, 0.135, -0.15, 0.15, 0.15)
ops.patch('rect', 1, 2, 8, -0.15, -0.15, -0.135, 0.15)
ops.patch('rect', 1, 8, 2, -0.135, -0.15, 0.135, -0.135)
ops.patch('rect', 1, 8, 2, -0.135, 0.135, 0.135, 0.15)
ops.section('Fiber', 2, '-GJ', 1000000)
ops.patch('rect', 1, 2, 8, 0.185, -0.1, 0.2, 0.1)
ops.patch('rect', 1, 2, 8, -0.2, -0.1, -0.185, 0.1)
ops.patch('rect', 1, 8, 1, -0.185, -0.005, 0.185, 0.005)
ops.geomTransf('Linear', 1, 1, 0, 0)
ops.geomTransf('Linear', 2, 0, 1, 0)
ops.geomTransf('Linear', 3, 0, 0, 1)
ops.beamIntegration('Lobatto', 1, 1, 5)
ops.beamIntegration('Lobatto', 2, 2, 5)
ops.element('dispBeamColumn', 1, 1, 5, 1, 1)
ops.element('dispBeamColumn', 2, 2, 6, 2, 1)
ops.element('dispBeamColumn', 3, 3, 7, 2, 1)
ops.element('dispBeamColumn', 4, 4, 8, 1, 1)
ops.element('dispBeamColumn', 5, 5, 9, 1, 1)
ops.element('dispBeamColumn', 6, 6, 10, 2, 1)
ops.element('dispBeamColumn', 7, 7, 11, 2, 1)
ops.element('dispBeamColumn', 8, 8, 12, 1, 1)
ops.element('dispBeamColumn', 9, 5, 6, 3, 2)
ops.element('dispBeamColumn', 10, 7, 8, 3, 2)
ops.element('dispBeamColumn', 11, 5, 7, 3, 2)
ops.element('dispBeamColumn', 12, 6, 8, 3, 2)
ops.element('dispBeamColumn', 13, 9, 10, 3, 2)
ops.element('dispBeamColumn', 14, 11, 12, 3, 2)
ops.element('dispBeamColumn', 15, 9, 11, 3, 2)
ops.element('dispBeamColumn', 16, 10, 12, 3, 2)
ops.fix(1, 1, 1, 1, 1, 1, 1)
ops.fix(2, 1, 1, 1, 1, 1, 1)
ops.fix(3, 1, 1, 1, 1, 1, 1)
ops.fix(4, 1, 1, 1, 1, 1, 1)
ops.timeSeries('Linear', 1, '-factor', 1)
ops.timeSeries('Linear', 2, '-factor', 1)
ops.timeSeries('Path', 3, '-dt', 0.01, '-values', 0.000840908, 0.000844842, 0.000809548, 0.000824524, 0.000767966, 0.000719588, 0.000633285, 0.000590233, 0.000582391, 0.00069904, 0.000804032, 0.000948918, 0.000886992, 0.000787204, 0.000681208, 0.000623982, 0.000470536, 0.000444893, 0.000593798, 0.000608993, 0.000806893, 0.000687889, 0.000455271, 0.000201726, -0.000411564, -0.000947325, -0.00113964, -0.000740051, 0.0000840168, 0.000437523, 0.000379079, 0.000458727, 0.0000956932, -0.000679532, -0.00167743, -0.00163689, -0.000713804, 0.000893942, 0.00297113, 0.00422922, 0.0051387, 0.00532618, 0.00443563, 0.00363423, 0.0027951, 0.00167538, 0.000582654, -0.000636907, -0.0015381, -0.000623149, 0.00160111, 0.0031849, 0.0032139, 0.00246817, 0.00147809, -0.000139002, -0.000388422, 0.000163284, -0.000614712, -0.00270317, -0.00336527, -0.00468386, -0.00673838, -0.0068528, -0.00325225, 0.00260962, 0.00871487, 0.0126877, 0.0111481, 0.00741467, 0.00559935, 0.00536775, 0.00755841, 0.00940731, 0.00823257, 0.00260951, -0.00417183, -0.00864587, -0.00814597, -0.00495399, 0.00227509, 0.00938665, 0.0151056, 0.0176408, 0.0175268, 0.0145427, 0.00821459, 0.000696991, -0.00730088, -0.0139278, -0.0173942, -0.0180048, -0.0152385, -0.00735455, 0.00278663, 0.0090295, 0.00885834, 0.00520056, 0.00088219, -0.000767596, -0.00329848, -0.00649952, -0.00838826, -0.0088356, -0.00661331, -0.00350816, -0.000269602, 0.00294625, 0.00187531, -0.0040117, -0.0123452, -0.0200975, -0.0266216, -0.0270661, -0.0206595, -0.00758329, 0.00539588, 0.0138275, 0.0194386, 0.0182804, 0.00890192, -0.000668921, -0.00874659, -0.0143637, -0.0196794, -0.0221067, -0.0185755, -0.0111585, -0.00327808, 0.00234704, 0.00538222, 0.00344354, -0.00253787, -0.010447, -0.0178144, -0.0196811, -0.015705, -0.00728751, 0.00177334, 0.0100023, 0.0166469, 0.020735, 0.0200932, 0.0147668, 0.0111828, 0.0101795, 0.00818449, 0.0067485, 0.00911366, 0.0133827, 0.0171562, 0.0157423, 0.00950115, -0.000169253, -0.00952683, -0.0144147, -0.0134909, -0.00956377, -0.00603779, -0.00107478, 0.00298415, 0.0059041, 0.00523821, 0.00328117, 0.00233918, 0.00061548, -0.00173932, -0.0021867, 0.000544236, 0.00799467, 0.0178452, 0.0277165, 0.0332296, 0.0348318, 0.0319091, 0.0281252, 0.0222669, 0.0161699, 0.00772055, -0.00140933, -0.0119613, -0.0229312, -0.03116, -0.0349468, -0.033679, -0.0255949, -0.0162442, -0.00867655, -0.00192444, 0.00275413, 0.00522868, 0.00894954, 0.0118243, 0.0146569, 0.0158431, 0.013905, 0.0116647, 0.00994776, 0.010786, 0.0137939, 0.0137003, 0.00823907, -0.000595011, -0.0117026, -0.0200883, -0.0185955, -0.00589728, 0.0151923, 0.0366175, 0.0559332, 0.0651138, 0.0645262, 0.0550519, 0.0303742, 0.000741238, -0.0271071, -0.0513602, -0.0604106, -0.0571375, -0.0393834, -0.0144237, 0.00854659, 0.0240864, 0.028446, 0.0181128, -0.00395519, -0.0286096, -0.0449609, -0.0517774, -0.0477839, -0.0348528, -0.00682135, 0.0190881, 0.030245, 0.0361933, 0.0347952, 0.0241442, 0.00941604, -0.00290975, -0.0076487, -0.00848806, -0.0104814, -0.0150997, -0.0219529, -0.0332821, -0.0471707, -0.0603644, -0.0642787, -0.057559, -0.0376409, -0.0147889, 0.00454846, 0.0166868, 0.026996, 0.036384, 0.0418328, 0.0439488, 0.0383969, 0.0215376, 0.00221954, -0.011702, -0.0167498, -0.0106186, 0.000146614, 0.00589848, 0.00315342, -0.00227526, -0.00377621, 0.00334337, 0.0159469, 0.0270768, 0.0273642, 0.0169769, -0.000213955, -0.0213999, -0.0408336, -0.0606136, -0.0708995, -0.0743553, -0.0693833, -0.0583478, -0.0263466, 0.0131441, 0.0484454, 0.0691595, 0.0767167, 0.0743611, 0.0644021, 0.0472741, 0.0247541, 0.00233996, -0.0149475, -0.0218559, -0.0217645, -0.0128451, 0.00135946, 0.0127139, 0.0200768, 0.0218827, 0.0199729, 0.0178013, 0.0132615, 0.00667718, -0.002334, -0.00983987, -0.0151844, -0.019459, -0.0248512, -0.0330346, -0.0415999, -0.0476763, -0.0484114, -0.04581, -0.0357154, -0.0179925, 0.00240761, 0.0179523, 0.0258474, 0.0260132, 0.0192309, 0.0104313, 0.000247196, -0.0119415, -0.0205118, -0.0218519, -0.0138347, 0.00172582, 0.0176481, 0.0265522, 0.0281012, 0.0245107, 0.0209083, 0.0212665, 0.0254315, 0.0330312, 0.0394197, 0.0411238, 0.0373439, 0.0240924, 0.00422819, -0.0127002, -0.0219749, -0.0230832, -0.0116283, 0.0114235, 0.0287677, 0.0391269, 0.0428046, 0.0361763, 0.0244279, 0.0147426, 0.00730022, 0.00390018, 0.00412024, 0.00455786, 0.00485315, 0.00400432, -0.000248991, -0.00952959, -0.022757, -0.0382035, -0.0506899, -0.0602368, -0.067818, -0.0729552, -0.0781328, -0.0849276, -0.0915936, -0.0945144, -0.0937375, -0.0909393, -0.0862941, -0.0831032, -0.0830009, -0.087436, -0.0970077, -0.109746, -0.118753, -0.122454, -0.112757, -0.0846514, -0.0404945, -0.00632938, 0.0128694, 0.0230073, 0.0241713, 0.0178185, 0.00785189, -0.00283281, -0.00331533, 0.00686308, 0.0228646, 0.0344295, 0.0432858, 0.0508053, 0.0572801, 0.060973, 0.0687426, 0.0824865, 0.108083, 0.140493, 0.166725, 0.166719, 0.128393, 0.0146649, -0.0617029, -0.0952312, -0.120898, -0.133036, -0.136502, -0.118659, -0.0927083, -0.072208, -0.067338, -0.0751625, -0.0923003, -0.10966, -0.124326, -0.124622, -0.118316, -0.0448582, 0.0788942, 0.152927, 0.197775, 0.23085, 0.236754, 0.22152, 0.176573, 0.108351, 0.0256395, -0.0152926, -0.0191396, -0.00879918, 0.00823985, 0.0153325, -0.0130061, -0.0765078, -0.129523, -0.159677, -0.18963, -0.220558, -0.235592, -0.24108, -0.233434, -0.222145, -0.207864, -0.189907, -0.162438, -0.127821, -0.0975376, -0.086521, -0.090978, -0.0955892, -0.0960377, -0.0871305, -0.0578159, 0.00703509, 0.0755539, 0.130049, 0.179593, 0.220108, 0.252678, 0.27553, 0.296985, 0.315232, 0.330264, 0.350583, 0.384564, 0.410041, 0.408977, 0.377503, 0.335288, 0.309222, 0.290967, 0.248555, 0.189958, 0.137253, 0.0861382, 0.0539661, 0.0413876, 0.0365092, 0.0413745, 0.0531404, 0.0651451, 0.0771059, 0.0915508, 0.0974254, 0.101147, 0.103309, 0.10502, 0.10542, 0.106188, 0.105337, 0.103987, 0.0888099, 0.0530079, -0.0565433, -0.202938, -0.244741, -0.210045, -0.210879, -0.235095, -0.251707, -0.235929, -0.208555, -0.17802, -0.150329, -0.135378, -0.129499, -0.132768, -0.162256, -0.196781, -0.212176, -0.159308, -0.104479, -0.0626616, -0.0236729, 0.00668876, 0.046391, 0.0513882, 0.055138, 0.0806961, 0.099166, 0.127577, 0.16222, 0.20552, 0.246129, 0.275531, 0.304067, 0.325336, 0.333368, 0.321938, 0.295881, 0.254699, 0.209647, 0.173921, 0.141581, 0.108796, 0.0773396, 0.0410928, 0.00474791, -0.0314165, -0.064492, -0.0869207, -0.109749, -0.138384, -0.146245, -0.140599, -0.124882, -0.0988958, -0.0755136, -0.0606926, -0.0665142, -0.0790671, -0.0958201, -0.119012, -0.141956, -0.168158, -0.191975, -0.216537, -0.238215, -0.257236, -0.269837, -0.279493, -0.274614, -0.255557, -0.228501, -0.196338, -0.162748, -0.131879, -0.106617, -0.0884159, -0.0729524, -0.0518694, -0.0128321, 0.0338762, 0.0798865, 0.116778, 0.148302, 0.167988, 0.172222, 0.163675, 0.140077, 0.0939925, 0.0298584, -0.0363624, -0.0917145, -0.128602, -0.158765, -0.178793, -0.182008, -0.152625, -0.108548, -0.0637322, -0.00973592, 0.0311558, 0.0609851, 0.0865172, 0.102623, 0.104047, '-factor', 9.80665, '-prependZero')
# @pysees generated begin {"kind":"leftOutPattern","writes":[{"entity":{"args":{"fact":1,"patternTag":2,"tsTag":2,"type":"Plain"},"children":[{"args":{"nodeTag":8,"values":[0.5,0.2,0,0,0,0]},"kind":"load"},{"args":{"nodeTag":12,"values":[1,0.4,0,0,0,0]},"kind":"load"}],"id":2,"patternType":"Plain"},"kind":"pattern"}]}
# Load pattern 2 is left out: no analysis lists it.
# @pysees generated end
# @pysees analysis begin {"command":{"blockId":"whole-model-recorder","params":{"directory":"out","dynamic":"Yes"},"type":"ANALYSIS_BLOCK"}}
ops.recorder('Node', '-file', 'out/disp.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, '-dof', 1, 2, 3, 4, 5, 6, 'disp')
ops.recorder('Node', '-file', 'out/reaction.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, '-dof', 1, 2, 3, 4, 5, 6, 'reaction')
ops.recorder('Node', '-file', 'out/vel.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, '-dof', 1, 2, 3, 4, 5, 6, 'vel')
ops.recorder('Node', '-file', 'out/accel.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, '-dof', 1, 2, 3, 4, 5, 6, 'accel')
ops.recorder('Element', '-file', 'out/eleLocalForce.out', '-time', '-ele', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 'localForce')
# @pysees analysis end
ops.pattern('Plain', 1, 1, '-fact', 1)
ops.eleLoad('-ele', 9, 10, 11, 12, 13, 14, 15, 16, '-type', '-beamUniform', 2000, -25000, 0)
# @pysees analysis begin {"command":{"blockId":"run-gravity-analysis","params":{"holdLoads":"Yes","maxIter":100,"patterns":[1],"steps":10,"testType":"NormDispIncr","tol":1e-10},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Plain')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.test('NormDispIncr', 1e-10, 100)
ops.algorithm('Newton')
ops.integrator('LoadControl', 0.1)
ops.analysis('Static')
ops.analyze(10)
ops.loadConst('-time', 0)
# @pysees analysis end
ops.pattern('UniformExcitation', 3, 1, '-accel', 3, '-fact', 0.5)
ops.pattern('UniformExcitation', 4, 2, '-accel', 3, '-fact', 0.35)
# @pysees analysis begin {"command":{"blockId":"run-earthquake-analysis","params":{"alphaM":0.5,"betaK":0.002,"dampingMode":"Coefficients","dt":0.01,"maxIter":100,"nSteps":600,"patterns":[3,4],"testType":"NormDispIncr","tol":1e-10},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Plain')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.test('NormDispIncr', 1e-10, 100)
ops.algorithm('Newton')
ops.setTime(0)
ops.rayleigh(0.5, 0.002, 0, 0)
ops.integrator('Newmark', 0.5, 0.25)
ops.analysis('Transient')
# PySees: recovery begin
_pysees_fallbacks = ((100, ('KrylovNewton',)), (10, ('NewtonLineSearch', '-type', 'RegulaFalsi', '-tol', 0.8, '-maxIter', 10, '-maxEta', 10)))
_pysees_failed = 0
_pysees_carry = (0, 0)  # piece size (halvings of dt) and converged pieces in a row the last step ended with

# True when an attempt converged, False when all failed, None once the step spent its failed attempts.
def _pysees_ladder(h, primary):
    global _pysees_failed
    for attempt in ([None] if primary else []) + list(_pysees_fallbacks):
        if attempt is not None:
            ops.test('NormDispIncr', 1e-10, attempt[0])
            ops.algorithm(*attempt[1])
        ok = ops.analyze(1, h) == 0
        if attempt is not None:
            ops.test('NormDispIncr', 1e-10, 100)
            ops.algorithm('Newton')
        if ok:
            return True
        _pysees_failed += 1
        if 60 and _pysees_failed >= 60:
            return None
    return False

def _pysees_analyze_step(dt, max_halvings):
    global _pysees_failed, _pysees_carry
    halvings, streak = _pysees_carry
    if streak >= 2 and halvings > 0:
        halvings, streak = halvings - 1, 0
    _pysees_carry, _pysees_failed = (0, 0), 0
    if halvings == 0:
        if ops.analyze(1, dt) == 0:
            return True
        _pysees_failed = 1
        ok = _pysees_ladder(dt, False)
        if ok is not False:
            return bool(ok)
        if max_halvings == 0:
            return False
        halvings, streak = 1, 0
    total, done = 2 ** max_halvings, 0
    while done < total:
        units = total >> halvings
        ok = _pysees_ladder(dt / 2 ** halvings, True)
        if ok is None:
            return False
        if ok:
            done, streak = done + units, streak + 1
            if streak >= 2 and halvings > 1 and done % (2 * units) == 0:
                halvings, streak = halvings - 1, 0
        elif halvings >= max_halvings:
            return False
        else:
            halvings, streak = halvings + 1, 0
    _pysees_carry = (halvings, streak)
    return True

for _pysees_step in range(600):
    if not _pysees_analyze_step(0.01, 8):
        print(f'Failed to converge at step {_pysees_step + 1}')
        break
# PySees: recovery end
ops.remove('loadPattern', 3)
ops.remove('loadPattern', 4)
# @pysees analysis end
