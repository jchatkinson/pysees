import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { Grid, GizmoHelper, GizmoViewport } from '@react-three/drei'
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { DirectionalLight, Object3D } from 'three'

/** A directional light fixed to the camera, shining along the view from a little above and to the left. */
function Headlight({ intensity }: { intensity: number }) {
  const camera = useThree((s) => s.camera), scene = useThree((s) => s.scene), invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    const light = new DirectionalLight('#ffffff', intensity), target = new Object3D()
    light.position.set(-0.35, 0.5, 0); target.position.set(0, 0, -1)
    light.target = target
    camera.add(light, target)
    // The camera must be in the scene for its children to light it.
    const added = !camera.parent
    if (added) scene.add(camera)
    invalidate()
    return () => { camera.remove(light, target); light.dispose(); if (added) scene.remove(camera) }
  }, [camera, scene, intensity, invalidate])
  return null
}

/** 3D models are Z-up, so the ground grid lies in the XY plane (drei's Grid is XZ by default); 2D models keep the default. */
export function SceneHelpers({ showGrid, ndm }: { showGrid: boolean; ndm: 2 | 3 }) {
  const { colors } = useSceneStyle()
  return (
    <>
      <color attach="background" args={[colors.background]} />
      {/* Physically based intensities (three r155+): a light of intensity π lights a surface facing it to its full colour. Only the extruded
          view's solids are lit. A headlight keeps the faces you look at lit from any side; the sky light sets horizontal faces apart. */}
      <ambientLight intensity={0.5 * Math.PI} />
      <directionalLight position={ndm === 3 ? [0.3, 0.5, 1] : [0.3, 1, 0.5]} intensity={0.25 * Math.PI} />
      <Headlight intensity={0.55 * Math.PI} />
      <axesHelper args={[2.5]} />
      <GizmoHelper alignment="bottom-right" margin={[72, 72]}>
        <GizmoViewport axisColors={['#dc2626', '#16a34a', '#2563eb']} labelColor="#111827" />
      </GizmoHelper>
      {showGrid && (
        <Grid
          position={[0, 0, 0]}
          rotation={ndm === 3 ? [Math.PI / 2, 0, 0] : [0, 0, 0]}
          args={[120, 120]}
          cellSize={1}
          cellThickness={0.5}
          cellColor={colors.groundCell}
          sectionSize={5}
          sectionThickness={1}
          sectionColor={colors.groundSection}
          fadeDistance={140}
          infiniteGrid
        />
      )}
    </>
  )
}
