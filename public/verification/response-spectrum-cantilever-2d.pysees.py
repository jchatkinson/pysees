import openseespy.opensees as ops

# @pysees project {"ndf":3,"ndm":2,"nextIds":{"beamIntegration":1,"element":7,"geomTransf":2,"material":1,"misc":1,"mpConstraint":1,"node":8,"pattern":1,"region":1,"section":1,"timeSeries":2},"version":1}
# @pysees layout {"gridlines":[],"levels":[],"nextGridlineId":1,"nextLevelId":1}
# @pysees report {"activeSavedPlotId":null,"nextSavedPlotId":1,"savedPlots":[]}
# @pysees display {"hiddenLoadPatterns":[],"numberFormat":{"digits":5,"labelDigits":3},"plotView":{"maximized":false,"nextSeriesId":1,"open":false,"pos":null,"series":[],"sharedX":true,"showEditor":true,"showStageTicks":true,"showStepMarker":true,"size":{"h":380,"w":520},"x":{"type":"step"}},"resultsView":{"contour":"Mx","contourDeformed":true,"contourLines":false,"fillDiagrams":true,"fps":5,"loop":true,"modeSpeed":0.5,"scales":{"axial":null,"deformed":null,"mode":null,"moment":null,"momentY":null,"shear":null,"shearZ":null,"torsion":null},"showEdges":true,"showReactions":false,"showUndeformed":true,"showValues":false,"smooth":true,"type":"none","wallReactions":true},"unitPrefs":{},"viewSettings":{}}
ops.wipe()
ops.model('basic', '-ndm', 2, '-ndf', 3)
ops.node(1, 0, 0)
ops.node(2, 0, 3)
ops.node(3, 0, 6)
ops.node(4, 0, 9)
ops.node(5, 0, 12)
ops.node(6, 0, 15)
ops.node(7, 0, 18)
ops.mass(2, 20000, 20000, 0)
ops.mass(3, 20000, 20000, 0)
ops.mass(4, 20000, 20000, 0)
ops.mass(5, 20000, 20000, 0)
ops.mass(6, 20000, 20000, 0)
ops.mass(7, 20000, 20000, 0)
ops.geomTransf('Linear', 1)
ops.element('elasticBeamColumn', 1, 1, 2, 0.36, 30000000000, 0.0108, 1)
ops.element('elasticBeamColumn', 2, 2, 3, 0.36, 30000000000, 0.0108, 1)
ops.element('elasticBeamColumn', 3, 3, 4, 0.36, 30000000000, 0.0108, 1)
ops.element('elasticBeamColumn', 4, 4, 5, 0.36, 30000000000, 0.0108, 1)
ops.element('elasticBeamColumn', 5, 5, 6, 0.36, 30000000000, 0.0108, 1)
ops.element('elasticBeamColumn', 6, 6, 7, 0.36, 30000000000, 0.0108, 1)
ops.fix(1, 1, 1, 1)
ops.timeSeries('Path', 1, '-values', 4, 9, 9, 4.5, 2.25, 1.125, '-time', 0, 0.1, 0.5, 1, 2, 4, '-factor', 1, '-useLast')
# @pysees analysis begin {"command":{"blockId":"whole-model-recorder","params":{"directory":"out"},"type":"ANALYSIS_BLOCK"}}
ops.recorder('Node', '-file', 'out/disp.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, '-dof', 1, 2, 3, 'disp')
ops.recorder('Node', '-file', 'out/reaction.out', '-time', '-node', 1, 2, 3, 4, 5, 6, 7, '-dof', 1, 2, 3, 'reaction')
ops.recorder('Element', '-file', 'out/eleLocalForce.out', '-time', '-ele', 1, 2, 3, 4, 5, 6, 'localForce')
# @pysees analysis end
# @pysees analysis begin {"command":{"blockId":"run-response-spectrum","params":{"damping":0.05,"direction":"X","modes":6,"rule":"CQC","scale":1.2,"seriesTag":1},"type":"ANALYSIS_BLOCK"}}
ops.constraints('Plain')
ops.numberer('RCM')
ops.system('BandGeneral')
ops.algorithm('Linear')
ops.integrator('LoadControl', 0)
ops.analysis('Static')
ops.eigen(6)
ops.modalProperties()
ops.timeSeries('Path', 2, '-values', 4, 9, 9, 4.5, 2.25, 1.125, '-time', 0, 0.1, 0.5, 1, 2, 4, '-factor', 1.2, '-useLast')
ops.responseSpectrumAnalysis(2, 1, '-mode', 1)
ops.responseSpectrumAnalysis(2, 1, '-mode', 2)
ops.responseSpectrumAnalysis(2, 1, '-mode', 3)
ops.responseSpectrumAnalysis(2, 1, '-mode', 4)
ops.responseSpectrumAnalysis(2, 1, '-mode', 5)
ops.responseSpectrumAnalysis(2, 1, '-mode', 6)
ops.remove('timeSeries', 2)
# @pysees analysis end
