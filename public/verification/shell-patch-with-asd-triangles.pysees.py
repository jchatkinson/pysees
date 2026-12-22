import openseespy.opensees as ops

# @pysees project {"ndf":6,"ndm":3,"nextIds":{"beamIntegration":1,"element":6,"geomTransf":1,"material":1,"misc":1,"mpConstraint":1,"node":10,"pattern":2,"region":1,"section":2,"timeSeries":2},"version":1}
# @pysees layout {"gridlines":[],"levels":[],"nextGridlineId":1,"nextLevelId":1}
# @pysees report {"activeSavedPlotId":null,"nextSavedPlotId":1,"savedPlots":[]}
# @pysees display {"hiddenLoadPatterns":[],"numberFormat":{"digits":5,"labelDigits":3},"plotView":{"maximized":false,"nextSeriesId":1,"open":false,"pos":null,"series":[],"sharedX":true,"showEditor":true,"showStageTicks":true,"showStepMarker":true,"size":{"h":380,"w":520},"x":{"type":"step"}},"resultsView":{"contour":"Mx","contourDeformed":true,"contourLines":false,"fillDiagrams":true,"fps":5,"loop":true,"modeSpeed":0.5,"scales":{"axial":null,"deformed":null,"mode":null,"moment":null,"momentY":null,"shear":null,"shearZ":null,"torsion":null},"showEdges":true,"showReactions":false,"showUndeformed":true,"showValues":false,"smooth":true,"type":"none","wallReactions":true},"unitPrefs":{},"viewSettings":{}}
ops.wipe()
ops.model('basic', '-ndm', 3, '-ndf', 6)
ops.node(1, 0, 0, 0)
ops.node(2, 2, 0.2, 0.62)
ops.node(3, 2.3, 1.7, 0.86)
ops.node(4, -0.1, 1.4, 0.10999999999999999)
ops.node(5, 4.2, 0.1, 1.27)
ops.node(6, 4.5, 1.6, 1.5099999999999998)
ops.node(7, 6, 0.9, 1.89)
ops.node(8, 5.6, 2.5, 1.93)
ops.node(9, 3.4, 2.9, 1.31)
ops.section('ElasticMembranePlateSection', 1, 30000, 0.25, 0.4, 0.002)
ops.element('ShellMITC4', 1, 1, 2, 3, 4, 1)
ops.element('ShellMITC4', 2, 2, 5, 6, 3, 1)
ops.element('ASDShellT3', 4, 6, 7, 8, 1)
ops.element('ASDShellT3', 5, 3, 6, 9, 1)
ops.fix(1, 1, 1, 1, 1, 1, 1)
ops.fix(4, 1, 1, 1, 1, 1, 1)
ops.timeSeries('Linear', 1, '-factor', 1)
# @pysees analysis begin {"command":{"blockId":"whole-model-recorder","params":{"directory":"out"},"type":"ANALYSIS_BLOCK"}}
ops.recorder('Node', '-file', 'out/disp.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, 8, 9, '-dof', 1, 2, 3, 4, 5, 6, 'disp')
ops.recorder('Node', '-file', 'out/reaction.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, 8, 9, '-dof', 1, 2, 3, 4, 5, 6, 'reaction')
ops.recorder('Element', '-file', 'out/eleForce-ShellMITC4.out', '-time', '-ele', 1, 2, 'force')
ops.recorder('Element', '-file', 'out/eleForce-ASDShellT3.out', '-time', '-ele', 4, 5, 'force')
ops.recorder('Element', '-file', 'out/eleShellStress-ShellMITC4.out', '-time', '-ele', 1, 2, 'stresses')
ops.recorder('Element', '-file', 'out/eleShellStress-ASDShellT3.out', '-time', '-ele', 4, 5, 'stresses')
# @pysees analysis end
ops.pattern('Plain', 1, 1, '-fact', 1)
ops.load(5, 1, -2, 3, 0.5, -0.7, 0.2)
ops.load(6, -0.5, 1.5, -4, 0.1, 0.3, -0.9)
# @pysees generated begin {"children":[{"child":{"args":{"bx":0,"by":0,"bz":-9.81,"eleTags":[1,2,4,5],"loadType":"Shell self-weight"},"kind":"eleLoad"},"index":2},{"child":{"args":{"eleTags":[1,2,4,5],"loadType":"Shell pressure","pressure":0.35},"kind":"eleLoad"},"index":3}],"kind":"shellLoads","patternId":1}
ops.eleLoad('-ele', 1, 2, '-type', '-selfWeight', 0, 0, 9.81)
# shell pressure from element 1
ops.load(1, -0.08006249999999997, -0.026687499999999986, 0.2668749999999998, 0, 0, 0)
# shell pressure from elements 1, 2
ops.load(2, -0.16852499999999998, -0.056174999999999975, 0.5617499999999999, 0, 0, 0)
# shell pressure from elements 1, 2, 5
ops.load(3, -0.22163749999999996, -0.07387916666666665, 0.7387916666666665, 0, 0, 0)
# shell pressure from element 1
ops.load(4, -0.08504999999999996, -0.028349999999999986, 0.2834999999999998, 0, 0, 0)
# shell pressure from element 2
ops.load(5, -0.0874125, -0.029137499999999983, 0.29137500000000005, 0, 0, 0)
# shell pressure from elements 2, 4, 5
ops.load(6, -0.1726375, -0.05754583333333335, 0.5754583333333334, 0, 0, 0)
# shell pressure from element 4
ops.load(7, -0.0371, -0.01236666666666668, 0.1236666666666666, 0, 0, 0)
# shell pressure from element 4
ops.load(8, -0.0371, -0.01236666666666668, 0.1236666666666666, 0, 0, 0)
# shell pressure from element 5
ops.load(9, -0.048124999999999994, -0.016041666666666687, 0.1604166666666667, 0, 0, 0)
# shell self-weight from element 5
ops.load(3, 0, 0, -0.0037725654268680364, 0, 0, 0)
# shell self-weight from elements 4, 5
ops.load(6, 0, 0, -0.006680870410489939, 0, 0, 0)
# shell self-weight from element 4
ops.load(7, 0, 0, -0.0029083049836219027, 0, 0, 0)
# shell self-weight from element 4
ops.load(8, 0, 0, -0.0029083049836219027, 0, 0, 0)
# shell self-weight from element 5
ops.load(9, 0, 0, -0.0037725654268680364, 0, 0, 0)
# @pysees generated end
# @pysees analysis begin {"command":{"blockId":"run-gravity-analysis","params":{"patterns":[1],"steps":2},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Plain')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.test('NormDispIncr', 0.000001, 25)
ops.algorithm('Newton')
ops.integrator('LoadControl', 0.5)
ops.analysis('Static')
ops.analyze(2)
ops.loadConst('-time', 0)
# @pysees analysis end
