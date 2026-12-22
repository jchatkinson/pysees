import openseespy.opensees as ops

# @pysees project {"ndf":3,"ndm":2,"nextIds":{"beamIntegration":1,"element":4,"geomTransf":2,"material":1,"misc":1,"mpConstraint":4,"node":8,"pattern":2,"region":1,"section":1,"timeSeries":2},"version":1}
# @pysees layout {"gridlines":[],"levels":[],"nextGridlineId":1,"nextLevelId":1}
# @pysees report {"activeSavedPlotId":null,"nextSavedPlotId":1,"savedPlots":[]}
# @pysees display {"hiddenLoadPatterns":[],"numberFormat":{"digits":5,"labelDigits":3},"plotView":{"maximized":false,"nextSeriesId":1,"open":false,"pos":null,"series":[],"sharedX":true,"showEditor":true,"showStageTicks":true,"showStepMarker":true,"size":{"h":380,"w":520},"x":{"type":"step"}},"resultsView":{"contour":"Mx","contourDeformed":true,"contourLines":false,"fillDiagrams":true,"fps":5,"loop":true,"modeSpeed":0.5,"scales":{"axial":null,"deformed":null,"mode":null,"moment":null,"momentY":null,"shear":null,"shearZ":null,"torsion":null},"showEdges":true,"showReactions":false,"showUndeformed":true,"showValues":false,"smooth":true,"type":"none","wallReactions":true},"unitPrefs":{},"viewSettings":{}}
ops.wipe()
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, 0, 3)
ops.node(3, 4, 0)
ops.node(4, 4, 3)
ops.node(5, 0.5, 3.5)
ops.node(6, 8, 0)
ops.node(7, 8, 3)
ops.geomTransf('Linear', 1)
ops.element('elasticBeamColumn', 1, 1, 2, 0.01, 200000000000, 0.0001, 1)
ops.element('elasticBeamColumn', 2, 3, 4, 0.01, 200000000000, 0.0002, 1)
ops.element('elasticBeamColumn', 3, 6, 7, 0.01, 200000000000, 0.00030000000000000003, 1)
# @pysees entity {"id":1,"kind":"mpConstraint"}
ops.equalDOF(2, 4, 1)
# @pysees entity {"id":2,"kind":"mpConstraint"}
ops.rigidLink('beam', 2, 5)
# @pysees entity {"id":3,"kind":"mpConstraint"}
ops.equalDOF_Mixed(2, 7, 1, 2, 1)
ops.fix(1, 1, 1, 1)
ops.fix(3, 1, 1, 1)
ops.fix(6, 1, 1, 1)
ops.timeSeries('Linear', 1, '-factor', 1)
# @pysees analysis begin {"command":{"blockId":"whole-model-recorder","params":{"directory":"out"},"type":"ANALYSIS_BLOCK"}}
ops.recorder('Node', '-file', 'out/disp.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, '-dof', 1, 2, 3, 'disp')
ops.recorder('Node', '-file', 'out/reaction.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, '-dof', 1, 2, 3, 'reaction')
ops.recorder('Element', '-file', 'out/eleLocalForce.out', '-time', '-ele', 1, 2, 3, 'localForce')
# @pysees analysis end
ops.pattern('Plain', 1, 1, '-fact', 1)
ops.load(5, 20000, -500000, 1000)
ops.load(4, 0, -100000, 0)
# @pysees analysis begin {"command":{"blockId":"run-gravity-analysis","params":{"patterns":[1],"steps":2},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Transformation')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.test('NormDispIncr', 0.000001, 25)
ops.algorithm('Newton')
ops.integrator('LoadControl', 0.5)
ops.analysis('Static')
ops.analyze(2)
ops.loadConst('-time', 0)
# @pysees analysis end
