/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * HDR video in a tool that writes ordinary 8-bit video: whether a stream is
 * HDR (from ffprobe's -show_streams), and the filter that converts it.
 */
const { execFile } = require('node:child_process');

/*
 * Null for ordinary video. For PQ or HLG (an iPhone's Dolby Vision is HLG
 * underneath), the filter that makes it ordinary BT.709, to go ahead of every
 * other filter on that input. HDR's reference white lands a little under full
 * white, so highlights keep some shape above it. The frames leave labelled
 * BT.709, with the HDR notes on them removed.
 */
function hdr(video) {
  if (!video) return null;
  let kind = { smpte2084: 'PQ', 'arib-std-b67': 'HLG' }[video.color_transfer];
  const dolby = (video.side_data_list || []).find((s) => s.dv_profile === 8);
  if (!kind && dolby && !video.color_transfer) kind = { 1: 'PQ', 4: 'HLG' }[dolby.dv_bl_signal_compatibility_id];
  if (!kind) return null;
  const transfer = kind === 'PQ' ? 'smpte2084' : 'arib-std-b67';
  return {
    kind,
    filter: `zscale=tin=${transfer}:min=bt2020nc:pin=bt2020:rin=${video.color_range === 'pc' ? 'pc' : 'tv'}:t=linear:npl=203,`
      + 'format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.7:peak=5:desat=0,'
      + 'zscale=t=bt709:m=bt709:r=tv,format=yuv420p,sidedata=mode=delete',
  };
}

/** Whether this ffmpeg has the two filters hdr() needs; one from PATH often has not. */
const canConvert = (ffmpeg) => new Promise((resolve) => {
  execFile(ffmpeg, ['-hide_banner', '-filters'], { windowsHide: true }, (err, out) => resolve(!err && / zscale /.test(out) && / tonemap /.test(out)));
});

module.exports = { hdr, canConvert };
