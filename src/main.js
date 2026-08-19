/**
 * main —— 应用装配入口
 * 顺序：three.min.js → data.js → GeoModule → DataModule → Render3D → UIModule → main
 */
(function () {
  'use strict';

  const dataInfo = APP.DataModule.init(window.APP_DATA);
  console.log(`[antipode] 数据就绪：位图 ${dataInfo.landBytes} 字节，城市 ${dataInfo.cities} 条`);

  const container = document.getElementById('gl');
  APP.Render3D.init(container);

  // 点选地球 → 定位
  APP.Render3D.state.onPick = (lat, lon) => {
    APP.Render3D.setLocation(lat, lon, { orient: false });
  };

  // 定位统一入口（搜索/坐标/我的位置）
  APP.UIModule.bind(APP.Render3D.state, {
    onLocate: (lat, lon, label) => {
      window.__lastPlace = label || null;
      APP.Render3D.setLocation(lat, lon, { orient: true });
    },
  });

  // 初始位置：URL 参数 ?lat=&lon= 优先，否则北京
  const params = new URLSearchParams(location.search);
  const qLat = parseFloat(params.get('lat'));
  const qLon = parseFloat(params.get('lon'));
  const hasQuery = isFinite(qLat) && isFinite(qLon)
    && qLat >= -90 && qLat <= 90 && qLon >= -180 && qLon <= 180;
  const start = hasQuery ? { lat: qLat, lon: qLon } : { lat: 39.9042, lon: 116.4074 };

  APP.Render3D.setLocation(start.lat, start.lon, { orient: true });
  console.log(`[antipode] 初始定位: ${start.lat}, ${start.lon}${hasQuery ? '（来自 URL）' : '（默认北京）'}`);
})();
