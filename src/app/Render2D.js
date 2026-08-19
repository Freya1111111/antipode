/**
 * Render2D —— Leaflet 2D 渲染器（WebGL 降级模式 / 2D 辅助）
 * 依赖：window.L（leaflet.js 1.9.4）、APP.GeoModule
 * 接口与 Render3D 对齐：init(container) / setLocation(lat, lon, opts) / state{onPick, onLocate}
 */
window.APP = window.APP || {};
APP.Render2D = (function () {
  'use strict';

  const G = () => APP.GeoModule;

  let map, markerFrom, markerTo, pathLayer;
  const state = { onPick: null, onLocate: null };

  function init(container) {
    map = L.map(container, {
      zoomControl: true,
      attributionControl: true,
      worldCopyJump: false,
      minZoom: 2,
    });

    // 图层：高德为主（国内可达性好），OSM 备选
    const amap = L.tileLayer(
      'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
      { subdomains: ['1', '2', '3', '4'], maxZoom: 18, attribution: '© 高德地图' }
    );
    const osm = L.tileLayer(
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '© OpenStreetMap contributors' }
    );
    amap.addTo(map);
    L.control.layers({ '高德地图': amap, 'OpenStreetMap': osm }).addTo(map);

    // 瓦片源自动故障切换：连续 3 次加载失败 → 切到备用源（高德↔OSM 互切）
    let activeLayer = amap;
    let failCount = 0;
    const onTileError = () => {
      failCount++;
      if (failCount >= 3) {
        const next = activeLayer === amap ? osm : amap;
        map.removeLayer(activeLayer);
        next.addTo(map);
        activeLayer = next;
        failCount = 0;
        console.warn('[antipode] 当前瓦片源连续失败，已自动切换备用源');
      }
    };
    amap.on('tileerror', onTileError);
    osm.on('tileerror', onTileError);

    // 矢量标记（无需图标资源）
    markerFrom = L.circleMarker([0, 0], {
      radius: 9, color: '#ff4455', fillColor: '#ff4455', fillOpacity: 0.85, weight: 2,
      draggable: true,
    });
    markerTo = L.circleMarker([0, 0], {
      radius: 9, color: '#33ccff', fillColor: '#33ccff', fillOpacity: 0.85, weight: 2,
    });
    markerFrom.addTo(map);
    markerTo.addTo(map);

    pathLayer = L.layerGroup().addTo(map);

    // 点击地图定位
    map.on('click', (e) => {
      if (state.onPick) state.onPick(e.latlng.lat, e.latlng.lng);
    });
    // 起点标记拖动微调
    markerFrom.on('dragend', () => {
      const ll = markerFrom.getLatLng();
      setLocation(ll.lat, ll.lng, { orient: false });
    });

    map.setView([20, 0], 2);
  }

  /** 大圆隧道路径（跨 ±180 自动分段） */
  function drawPath(a, b) {
    pathLayer.clearLayers();
    const segs = G().greatCircleSegments(a, b, 1);
    for (const seg of segs) {
      L.polyline(seg, { color: '#33ccff', weight: 2, opacity: 0.75, dashArray: '6 8' }).addTo(pathLayer);
    }
  }

  function setLocation(lat, lon, opts) {
    const o = opts || {};
    const a = { lat, lon };
    const b = G().antipode(lat, lon);
    markerFrom.setLatLng([a.lat, a.lon]);
    markerTo.setLatLng([b.lat, b.lon]);
    drawPath(a, b);
    if (o.orient !== false) {
      map.setView([a.lat, a.lon], Math.max(map.getZoom(), 4));
    }
    if (state.onLocate) state.onLocate(a, b);
  }

  return { init, setLocation, state };
})();
