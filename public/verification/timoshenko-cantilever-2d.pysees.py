import openseespy.opensees as ops

# @pysees project {"ndf":3,"ndm":2,"nextIds":{"beamIntegration":1,"element":5,"geomTransf":2,"material":1,"misc":1,"mpConstraint":1,"node":6,"pattern":2,"region":1,"section":1,"timeSeries":2},"version":1}
# @pysees layout {"gridlines":[],"levels":[],"nextGridlineId":1,"nextLevelId":1}
# @pysees report {"activeSavedPlotId":null,"nextSavedPlotId":1,"savedPlots":[]}
# @pysees display {"hiddenLoadPatterns":[],"numberFormat":{"digits":5,"labelDigits":3},"plotView":{"maximized":false,"nextSeriesId":1,"open":false,"pos":null,"series":[],"sharedX":true,"showEditor":true,"showStageTicks":true,"showStepMarker":true,"size":{"h":380,"w":520},"x":{"type":"step"}},"resultsView":{"contour":"Mx","contourDeformed":true,"contourLines":false,"fillDiagrams":true,"fps":5,"loop":true,"modeSpeed":0.5,"scales":{"axial":null,"deformed":null,"mode":null,"moment":null,"momentY":null,"shear":null,"shearZ":null,"torsion":null},"showEdges":true,"showReactions":false,"showUndeformed":true,"showValues":false,"smooth":true,"type":"none","wallReactions":true},"unitPrefs":{},"viewSettings":{}}
ops.wipe()
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, 0.75, 0)
ops.node(3, 1.5, 0)
ops.node(4, 2.25, 0)
ops.node(5, 3, 0)
ops.geomTransf('Linear', 1)
ops.element('ElasticTimoshenkoBeam', 1, 1, 2, 30000000000, 12500000000, 0.48, 0.05759999999999999, 0.4, 1)
ops.element('ElasticTimoshenkoBeam', 2, 2, 3, 30000000000, 12500000000, 0.48, 0.05759999999999999, 0.4, 1)
ops.element('ElasticTimoshenkoBeam', 3, 3, 4, 30000000000, 12500000000, 0.48, 0.05759999999999999, 0.4, 1)
ops.element('ElasticTimoshenkoBeam', 4, 4, 5, 30000000000, 12500000000, 0.48, 0.05759999999999999, 0.4, 1)
ops.fix(1, 1, 1, 1)
ops.timeSeries('Linear', 1, '-factor', 1)
# @pysees analysis begin {"command":{"blockId":"whole-model-recorder","params":{"directory":"out"},"type":"ANALYSIS_BLOCK"}}
ops.recorder('Node', '-file', 'out/disp.out', '-time', '-node', 1, 2, 3, 4, 5, '-dof', 1, 2, 3, 'disp')
ops.recorder('Node', '-file', 'out/reaction.out', '-time', '-node', 1, 2, 3, 4, 5, '-dof', 1, 2, 3, 'reaction')
ops.recorder('Element', '-file', 'out/eleLocalForce.out', '-time', '-ele', 1, 2, 3, 4, 'localForce')
# @pysees analysis end
ops.pattern('Plain', 1, 1, '-fact', 1)
ops.load(5, 0, -200000, 0)
ops.eleLoad('-ele', 1, 2, 3, 4, '-type', '-beamUniform', -50000, 0)
# @pysees analysis begin {"command":{"blockId":"run-gravity-analysis","params":{"holdLoads":"Yes","patterns":[1],"steps":5},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Plain')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.test('NormDispIncr', 0.000001, 25)
ops.algorithm('Newton')
ops.integrator('LoadControl', 0.2)
ops.analysis('Static')
ops.analyze(5)
ops.loadConst('-time', 0)
# @pysees analysis end
