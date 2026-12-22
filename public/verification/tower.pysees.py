import openseespy.opensees as ops

# @pysees project {"ndf":6,"ndm":3,"nextIds":{"beamIntegration":1,"element":57,"geomTransf":3,"material":1,"misc":1,"mpConstraint":1,"node":46,"pattern":2,"region":1,"section":2,"timeSeries":2},"version":1}
# @pysees layout {"gridlines":[],"levels":[{"height":0,"id":1,"label":"A"},{"height":3,"id":2,"label":"B"},{"height":3,"id":3,"label":"C"}],"nextGridlineId":1,"nextLevelId":4}
# @pysees report {"activeSavedPlotId":null,"nextSavedPlotId":1,"savedPlots":[]}
# @pysees display {"hiddenLoadPatterns":[],"numberFormat":{"digits":5,"labelDigits":3},"plotView":{"maximized":false,"nextSeriesId":1,"open":false,"pos":null,"series":[],"sharedX":true,"showEditor":true,"showStageTicks":true,"showStepMarker":true,"size":{"h":380,"w":520},"x":{"type":"step"}},"resultsView":{"contour":"Mx","contourDeformed":true,"contourLines":false,"fillDiagrams":true,"fps":5,"loop":true,"modeSpeed":0.5,"scales":{"axial":null,"deformed":null,"mode":null,"moment":null,"momentY":null,"shear":null,"shearZ":null,"torsion":null},"showEdges":true,"showReactions":false,"showUndeformed":true,"showValues":false,"smooth":true,"type":"none","wallReactions":true},"unitPrefs":{},"viewSettings":{}}
ops.wipe()
ops.model('basic', '-ndm', 3, '-ndf', 6)
ops.node(1, 0, 0, 0)
ops.node(3, 6, 0, 0)
ops.node(5, 12, 0, 0)
ops.node(11, 0, 6, 0)
ops.node(13, 6, 6, 0)
ops.node(15, 12, 6, 0)
ops.node(16, 0, 0, 3)
ops.node(17, 3, 0, 3)
ops.node(18, 6, 0, 3)
ops.node(19, 9, 0, 3)
ops.node(20, 12, 0, 3)
ops.node(21, 0, 3, 3)
ops.node(22, 3, 3, 3)
ops.node(23, 6, 3, 3)
ops.node(24, 9, 3, 3)
ops.node(25, 12, 3, 3)
ops.node(26, 0, 6, 3)
ops.node(27, 3, 6, 3)
ops.node(28, 6, 6, 3)
ops.node(29, 9, 6, 3)
ops.node(30, 12, 6, 3)
ops.node(31, 0, 0, 6)
ops.node(32, 3, 0, 6)
ops.node(33, 6, 0, 6)
ops.node(34, 9, 0, 6)
ops.node(35, 12, 0, 6)
ops.node(36, 0, 3, 6)
ops.node(37, 3, 3, 6)
ops.node(38, 6, 3, 6)
ops.node(39, 9, 3, 6)
ops.node(40, 12, 3, 6)
ops.node(41, 0, 6, 6)
ops.node(42, 3, 6, 6)
ops.node(43, 6, 6, 6)
ops.node(44, 9, 6, 6)
ops.node(45, 12, 6, 6)
ops.section('ElasticMembranePlateSection', 1, 30000000000, 0.2, 0.2, 2400)
ops.geomTransf('Linear', 1, 1, 0, 0)
ops.geomTransf('Linear', 2, 0, 0, 1)
ops.element('elasticBeamColumn', 1, 1, 16, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 2, 16, 31, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 3, 3, 18, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 4, 18, 33, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 5, 5, 20, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 6, 20, 35, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 7, 11, 26, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 8, 26, 41, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 9, 13, 28, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 10, 28, 43, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 11, 15, 30, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 12, 30, 45, 0.36, 30000000000, 12500000000, 0.018, 0.0108, 0.0108, 1)
ops.element('elasticBeamColumn', 13, 16, 17, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 14, 17, 18, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 15, 18, 19, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 16, 19, 20, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 17, 26, 27, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 18, 27, 28, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 19, 28, 29, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 20, 29, 30, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 21, 16, 21, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 22, 21, 26, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 23, 18, 23, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 24, 23, 28, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 25, 20, 25, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 26, 25, 30, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 27, 31, 32, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 28, 32, 33, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 29, 33, 34, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 30, 34, 35, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 31, 41, 42, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 32, 42, 43, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 33, 43, 44, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 34, 44, 45, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 35, 31, 36, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 36, 36, 41, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 37, 33, 38, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 38, 38, 43, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 39, 35, 40, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('elasticBeamColumn', 40, 40, 45, 0.28, 30000000000, 12500000000, 0.0075, 0.0114, 0.0037, 2)
ops.element('ShellMITC4', 41, 16, 17, 22, 21, 1)
ops.element('ShellMITC4', 42, 17, 18, 23, 22, 1)
ops.element('ShellMITC4', 43, 18, 19, 24, 23, 1)
ops.element('ShellMITC4', 44, 19, 20, 25, 24, 1)
ops.element('ShellMITC4', 45, 21, 22, 27, 26, 1)
ops.element('ShellMITC4', 46, 22, 23, 28, 27, 1)
ops.element('ShellMITC4', 47, 23, 24, 29, 28, 1)
ops.element('ShellMITC4', 48, 24, 25, 30, 29, 1)
ops.element('ShellMITC4', 49, 31, 32, 37, 36, 1)
ops.element('ShellMITC4', 50, 32, 33, 38, 37, 1)
ops.element('ShellMITC4', 51, 33, 34, 39, 38, 1)
ops.element('ShellMITC4', 52, 34, 35, 40, 39, 1)
ops.element('ShellMITC4', 53, 36, 37, 42, 41, 1)
ops.element('ShellMITC4', 54, 37, 38, 43, 42, 1)
ops.element('ShellMITC4', 55, 38, 39, 44, 43, 1)
ops.element('ShellMITC4', 56, 39, 40, 45, 44, 1)
ops.fix(1, 1, 1, 1, 1, 1, 1)
ops.fix(3, 1, 1, 1, 1, 1, 1)
ops.fix(5, 1, 1, 1, 1, 1, 1)
ops.fix(11, 1, 1, 1, 1, 1, 1)
ops.fix(13, 1, 1, 1, 1, 1, 1)
ops.fix(15, 1, 1, 1, 1, 1, 1)
ops.timeSeries('Linear', 1, '-factor', 1)
# @pysees analysis begin {"command":{"blockId":"whole-model-recorder","params":{"directory":"out"},"type":"ANALYSIS_BLOCK"}}
ops.recorder('Node', '-file', 'out/disp.out', '-time', '-node', 1, 3, 5, 11, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, '-dof', 1, 2, 3, 4, 5, 6, 'disp')
ops.recorder('Node', '-file', 'out/reaction.out', '-time', '-node', 1, 3, 5, 11, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, '-dof', 1, 2, 3, 4, 5, 6, 'reaction')
ops.recorder('Element', '-file', 'out/eleLocalForce.out', '-time', '-ele', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 'localForce')
ops.recorder('Element', '-file', 'out/eleForce.out', '-time', '-ele', 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 'force')
ops.recorder('Element', '-file', 'out/eleShellStress.out', '-time', '-ele', 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 'stresses')
# @pysees analysis end
# @pysees analysis begin {"command":{"blockId":"run-eigen-analysis","params":{"modes":6},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Plain')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.eigen(6)
# @pysees analysis end
# @pysees entity {"id":1,"kind":"pattern","name":"Dead"}
ops.pattern('Plain', 1, 1, '-fact', 1)
ops.eleLoad('-ele', 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, '-type', '-selfWeight', 0, 0, 9.81)
# @pysees generated begin {"children":[{"child":{"args":{"eleTags":[41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56],"loadType":"Shell pressure","pressure":-3500},"kind":"eleLoad"},"index":1}],"kind":"shellLoads","patternId":1}
# shell pressure from element 41
ops.load(16, 0, 0, -7874.999999999998, 0, 0, 0)
# shell pressure from elements 41, 42
ops.load(17, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 42, 43
ops.load(18, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 43, 44
ops.load(19, 0, 0, -15749.999999999993, 0, 0, 0)
# shell pressure from element 44
ops.load(20, 0, 0, -7874.999999999994, 0, 0, 0)
# shell pressure from elements 41, 45
ops.load(21, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 41, 42, 45, 46
ops.load(22, 0, 0, -31499.99999999999, 0, 0, 0)
# shell pressure from elements 42, 43, 46, 47
ops.load(23, 0, 0, -31499.999999999993, 0, 0, 0)
# shell pressure from elements 43, 44, 47, 48
ops.load(24, 0, 0, -31499.999999999985, 0, 0, 0)
# shell pressure from elements 44, 48
ops.load(25, 0, 0, -15749.999999999987, 0, 0, 0)
# shell pressure from element 45
ops.load(26, 0, 0, -7874.999999999997, 0, 0, 0)
# shell pressure from elements 45, 46
ops.load(27, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 46, 47
ops.load(28, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 47, 48
ops.load(29, 0, 0, -15749.999999999993, 0, 0, 0)
# shell pressure from element 48
ops.load(30, 0, 0, -7874.999999999994, 0, 0, 0)
# shell pressure from element 49
ops.load(31, 0, 0, -7874.999999999998, 0, 0, 0)
# shell pressure from elements 49, 50
ops.load(32, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 50, 51
ops.load(33, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 51, 52
ops.load(34, 0, 0, -15749.999999999993, 0, 0, 0)
# shell pressure from element 52
ops.load(35, 0, 0, -7874.999999999994, 0, 0, 0)
# shell pressure from elements 49, 53
ops.load(36, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 49, 50, 53, 54
ops.load(37, 0, 0, -31499.99999999999, 0, 0, 0)
# shell pressure from elements 50, 51, 54, 55
ops.load(38, 0, 0, -31499.999999999993, 0, 0, 0)
# shell pressure from elements 51, 52, 55, 56
ops.load(39, 0, 0, -31499.999999999985, 0, 0, 0)
# shell pressure from elements 52, 56
ops.load(40, 0, 0, -15749.999999999987, 0, 0, 0)
# shell pressure from element 53
ops.load(41, 0, 0, -7874.999999999997, 0, 0, 0)
# shell pressure from elements 53, 54
ops.load(42, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 54, 55
ops.load(43, 0, 0, -15749.999999999996, 0, 0, 0)
# shell pressure from elements 55, 56
ops.load(44, 0, 0, -15749.999999999993, 0, 0, 0)
# shell pressure from element 56
ops.load(45, 0, 0, -7874.999999999994, 0, 0, 0)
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
