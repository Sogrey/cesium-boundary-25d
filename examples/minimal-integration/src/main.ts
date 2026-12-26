import * as Cesium from 'cesium';
import { BoundaryRenderer, DataVSource } from 'cesium-boundary-25d';

async function main() {
  const viewer = new Cesium.Viewer('cesiumContainer', {
    baseLayer: false,
    terrain: undefined,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    geocoder: false,
    homeButton: false,
    navigationHelpButton: false,
    sceneModePicker: false,
    baseLayerPicker: false,
    infoBox: false,
    selectionIndicator: false,
  });

  viewer.imageryLayers.addImageryProvider(
    await Cesium.ArcGisMapServerImageryProvider.fromUrl(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer',
    ),
  );

  const renderer = new BoundaryRenderer(viewer.scene);
  const boundary = await new DataVSource().load('320000'); // 江苏省
  renderer.create(boundary); // 缺省配置即可出效果

  // 把相机定位到江苏（正俯视）
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(119.1695, 32.9405, 1200000),
    orientation: { heading: 0, pitch: (-90 * Math.PI) / 180, roll: 0 },
  });
}

main();
