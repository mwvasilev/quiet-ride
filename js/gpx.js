const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A GPX track. It starts wherever the rider starts, so it is only ever saved on their own phone. */
export function toGpx(name, points) {
  const track = points.map(([lon, lat]) => `<trkpt lat="${lat.toFixed(5)}" lon="${lon.toFixed(5)}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Lemon Squeezy" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${escape(name)}</name><copyright author="OpenStreetMap contributors"><license>https://www.openstreetmap.org/copyright</license></copyright></metadata>
<trk><name>${escape(name)}</name><type>cycling</type><trkseg>
${track}
</trkseg></trk>
</gpx>
`;
}
