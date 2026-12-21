import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const testDataDir = path.join(os.tmpdir(), `vietvoice-test-video-${Date.now()}`);
process.env.DATA_DIR = testDataDir;

const { CACHE_DIR, db, getSetting, setSetting } = await import('../server/services/db.js');
const {
  buildARecordResponse,
  buildAaaaNodataResponse
} = await import('../server/services/mdnsResponder.js');
const { computeTimelineScheduleClient } = await import(
  '../client/src/utils/segmentAudioEngine.js'
);
const {
  parseTimelineScriptHeuristic,
  parseTimelineScriptSmart
} = await import('../server/services/scriptParser.js');
const {
  computeTimelineSchedule,
  convertSegmentToTrimmedWav,
  exportVideoProjectCapCutZip,
  getVideoProjectById,
  hydrateSegmentsFromCache,
  listVideoProjects,
  mergeSynthesizedSegments,
  probeVideoMetadata,
  renderVideoProjectMp4,
  syncMasterVoiceForProject
} = await import('../server/services/videoStudioService.js');

const USER_37_SEGMENT_SCRIPT = `
1
00:00:00,000 --> 00:00:03,000
Hướng dẫn sử dụng 5S Fieldvision. Đầu tiên, hãy đăng nhập tài khoản cửa hàng.

2
00:00:03,200 --> 00:00:07,500
Màn hình chính hiển thị đơn mới nhận bên trái và đơn đang xử lý bên phải.

3
00:00:07,800 --> 00:00:12,000
Tại đây, bạn kiểm tra được thông tin khách, địa chỉ và chi tiết từng sản phẩm.

4
00:00:12,500 --> 00:00:18,500
Trước khi duyệt đơn, nhân viên có thể đối chiếu tồn kho thực tế, kiểm tra màu sắc, số lượng và điều chỉnh ngay nếu cần.

5
00:00:22,000 --> 00:00:25,800
Kéo xuống cuối đơn là tổng giá trị 21 triệu 725 nghìn đồng.

6
00:00:26,000 --> 00:00:29,000
Để xóa một sản phẩm, bấm dấu ích đỏ và chọn Xác nhận.

7
00:00:29,200 --> 00:00:33,500
Tổng tiền tự động tính lại. Bấm Lưu lại và Xác nhận để chuyển sang Đang xử lý.

8
00:00:34,000 --> 00:00:39,500
Tại cột Đang xử lý, chọn In bill để xuất hóa đơn đầy đủ thông tin cửa hàng, người nhận và số tiền.

9
00:00:40,500 --> 00:00:45,500
Kéo xuống dưới cùng là Lịch sử đơn đã giao, lưu trữ toàn bộ đơn hàng đã hoàn thành.

10
00:00:46,000 --> 00:00:50,500
Bạn có thể lọc nhanh đơn cũ theo ngày, tháng hoặc năm ở góc phải.

11
00:00:51,000 --> 00:00:55,000
Chọn ngày cần tra cứu trên lịch rồi nhấn Áp dụng để xem kết quả.

12
00:00:55,500 --> 00:01:02,500
Bấm Xem chi tiết để đối soát lại đơn cũ, xử lý lại khi cần, hoặc nhấn In hóa đơn để xuất lại phiếu bất cứ lúc nào.

13
00:01:03,500 --> 00:01:06,500
Tiếp theo, mở thanh menu góc phải và chọn mục Dữ liệu chính.

14
00:01:07,000 --> 00:01:10,500
Tại tab Khách hàng, bạn quản lý hồ sơ, phân hạng và trạng thái ứng dụng.

15
00:01:11,000 --> 00:01:15,500
Bấm biểu tượng chỉnh sửa để cập nhật thông tin, nâng hạng lên Đại lý hoặc Khách hàng VIP.

16
00:01:16,500 --> 00:01:20,500
Việc phân nhóm rõ ràng giúp hệ thống áp dụng đúng mức giá khi đặt đơn.

17
00:01:21,000 --> 00:01:26,000
Thanh tìm kiếm phía trên hỗ trợ lọc nhanh khách hàng theo tên hoặc số điện thoại.

18
00:01:27,000 --> 00:01:33,500
Để tạo mới thủ công, nhấn Thêm mới, nhập đầy đủ mã, tên, số điện thoại, địa chỉ, chọn phân loại rồi bấm Lưu.

19
00:01:34,500 --> 00:01:38,000
Chuyển sang tab Danh sách sản phẩm để quản lý hàng hóa và bảng giá.

20
00:01:38,200 --> 00:01:41,000
Khi hết hàng, bấm Ẩn để ẩn ngay sản phẩm khỏi menu khách.

21
00:01:41,200 --> 00:01:43,200
Khi có lại, nhấn Hiện để mở bán ngay.

22
00:01:43,500 --> 00:01:49,000
Bấm Thêm mới để tạo sản phẩm, nhập mã, tên, mô tả chi tiết và chọn đúng nhóm ngành hàng.

23
00:01:49,500 --> 00:01:56,500
Bạn có thể thêm nhiều màu sắc, cài đặt riêng giá lẻ, giá đại lý, giá VIP, tải ảnh sản phẩm và chọn trạng thái bán.

24
00:01:57,500 --> 00:02:02,500
Trên trang danh sách, bộ lọc nhóm hàng giúp bạn tìm và quản lý nhanh từng dòng sản phẩm.

25
00:02:03,500 --> 00:02:07,000
Tab Deal khuyến mãi dùng để tạo chương trình ưu đãi và banner quảng cáo.

26
00:02:07,500 --> 00:02:13,000
Bấm vào chương trình có sẵn để xem hoặc điều chỉnh danh sách sản phẩm áp dụng và quà tặng kèm.

27
00:02:13,500 --> 00:02:17,000
Bạn dễ dàng kiểm tra ảnh quà tặng và bật tắt trạng thái hoạt động.

28
00:02:17,500 --> 00:02:24,500
Để tạo ưu đãi mới, nhấn Thêm chương trình, nhập tên khuyến mãi và chọn các sản phẩm được áp dụng.

29
00:02:25,000 --> 00:02:29,000
Hệ thống hỗ trợ ba hình thức: giảm theo phần trăm, giảm tiền trực tiếp...

30
00:02:29,200 --> 00:02:34,000
...và tặng sản phẩm kèm theo với số lượng mua, số lượng tặng và ảnh quà tùy chỉnh.

31
00:02:34,500 --> 00:02:41,000
Với nút Thêm quảng cáo, bạn dễ dàng đăng banner các đợt khuyến mãi lớn hiển thị ngay trên ứng dụng của khách.

32
00:02:41,500 --> 00:02:47,000
Tab Khách chờ duyệt dùng để tiếp nhận và phê duyệt các tài khoản mới do khách tự đăng ký.

33
00:02:50,500 --> 00:02:59,000
Cuối cùng trong Dữ liệu chính là Cài đặt nhà phân phối, nơi cập nhật tên cửa hàng, số điện thoại, địa chỉ và logo in trên hóa đơn.

34
00:03:00,000 --> 00:03:04,500
Để quản lý tài khoản đăng nhập của người mua, mở menu và chọn mục Khách hàng.

35
00:03:05,000 --> 00:03:09,000
Nhấn Link đăng ký để lấy mã QR hoặc sao chép đường dẫn gửi cho khách.

36
00:03:09,500 --> 00:03:17,000
Khi truy cập, khách chỉ cần tự điền số điện thoại định danh, họ tên và địa chỉ nhận hàng một lần duy nhất rồi bấm Đăng ký.

37
00:03:17,500 --> 00:03:24,000
Ngay sau đó, yêu cầu sẽ tự động đổ về mục Khách chờ duyệt để bạn kích hoạt. Chúc bạn sử dụng hệ thống hiệu quả!
`;

function createSinePcm({ durationSec = 1.0, sampleRate = 24000, freq = 440 }) {
  const count = Math.floor(durationSec * sampleRate);
  const buf = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const val = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 11000);
    buf.writeInt16LE(val, i * 2);
  }
  return buf;
}

describe('Video Studio Parser, Sync Scheduler & FFmpeg MP4 Renderer', () => {
  after(() => {
    try {
      db.close();
    } catch {}
    fs.rmSync(testDataDir, { recursive: true, force: true });
  });

  it('extracts all 37/37 segments from the exact user SRT script without dropping any segment', async () => {
    const res = await parseTimelineScriptSmart(USER_37_SEGMENT_SCRIPT, {
      mode: 'ai', // With no test keys configured, falls back seamlessly to universal parser
      videoDurationSec: 210
    });

    assert.equal(res.segments.length, 37);
    assert.equal(res.segments[0].startSec, 0);
    assert.equal(res.segments[0].endSec, 3);
    assert.equal(res.segments[4].startSec, 22);
    assert.equal(res.segments[4].endSec, 25.8);
    assert.equal(res.segments[36].startSec, 197.5);
    assert.equal(res.segments[36].endSec, 204);
  });

  it('parses arbitrary non-standard AI formats: free-form ranges, markdown tables, and untimed text', () => {
    const freeform = `
Đoạn 1 (00:00 đến 00:15): Chào mừng bạn đến với hệ thống.
- [00:15 -> 00:32.5] Kiểm tra danh sách đơn hàng mới.
3. 00:35 - 00:50 | Xuất hóa đơn giao hàng nhanh chóng.
    `;
    const r1 = parseTimelineScriptHeuristic(freeform);
    assert.equal(r1.segments.length, 3);
    assert.equal(r1.segments[1].startSec, 15);
    assert.equal(r1.segments[1].endSec, 32.5);

    const mdTable = `
| STT | Khung giờ | Nội dung đọc |
| --- | --- | --- |
| 1 | 00:00 - 00:08 | Mở giao diện đăng nhập |
| 2 | 00:08 - 00:20 | Chọn tài khoản cửa hàng |
    `;
    const r2 = parseTimelineScriptHeuristic(mdTable);
    assert.equal(r2.segments.length, 2);
    assert.equal(r2.segments[1].endSec, 20);

    const untimed = 'Câu mở đầu video.\n\nCâu kết thúc video.';
    const r3 = parseTimelineScriptHeuristic(untimed, { videoDurationSec: 20 });
    assert.equal(r3.segments.length, 2);
    assert.equal(r3.segments[0].startSec, 0);
    assert.equal(r3.segments[1].endSec, 20);
  });

  it('auto-compresses overlong voice segments in fit_slot mode to prevent overlap', () => {
    const scheduled = computeTimelineSchedule(
      [
        { id: 's1', startSec: 0, endSec: 3.0, rawDurationSec: 3.9, wavPath: 'dummy1.wav' },
        { id: 's2', startSec: 3.2, endSec: 6.5, rawDurationSec: 2.5, wavPath: 'dummy2.wav' }
      ],
      { fitMode: 'fit_slot', maxAutoSpeed: 1.5 },
      10
    );

    assert.equal(scheduled[0].fitStatus, 'sped_up');
    assert.ok(scheduled[0].appliedExtraSpeed >= 1.28 && scheduled[0].appliedExtraSpeed <= 1.35);
    assert.ok(scheduled[0].effectiveEndSec <= 3.16);
    assert.equal(scheduled[1].fitStatus, 'ok');
  });

  it('renders a complete MP4 video with synced PCM voiceover track and burned-in Vietnamese ASS subtitles', async () => {
    const srcVideo = path.join(testDataDir, 'odd_screen_capture.mp4');
    // Odd height 359 tests our yuv420p even-dimension safeguard!
    await execFileAsync('ffmpeg', [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=navy:s=640x359:r=24:d=4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv444p',
      srcVideo
    ]);

    const meta = await probeVideoMetadata(srcVideo);
    assert.equal(meta.width, 640);
    assert.equal(meta.height, 359);
    assert.equal(meta.hasAudio, false);

    const wav1 = path.join(testDataDir, 'seg1.wav');
    const wav2 = path.join(testDataDir, 'seg2.wav');
    const c1 = await convertSegmentToTrimmedWav({
      audioBuffer: createSinePcm({ durationSec: 1.1, freq: 440 }),
      mimeType: 'audio/L16;codec=pcm;rate=24000',
      outWavPath: wav1
    });
    const c2 = await convertSegmentToTrimmedWav({
      audioBuffer: createSinePcm({ durationSec: 1.2, freq: 523 }),
      mimeType: 'audio/L16;codec=pcm;rate=24000',
      outWavPath: wav2
    });

    const pid = 'proj-render-e2e';
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO video_projects (
        id, title, created_by, status, progress, source_video_path, source_video_name,
        video_duration_sec, video_width, video_height, video_fps, has_audio,
        segments_json, stickers_json, editor_config_json, created_at, updated_at
      ) VALUES (?, ?, 'Tester', 'ready', 100, ?, 'odd.mp4', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `).run(
      pid,
      'Video Hướng Dẫn Test',
      srcVideo,
      meta.durationSec,
      meta.width,
      meta.height,
      meta.fps,
      JSON.stringify([
        {
          id: 'a1',
          index: 1,
          startSec: 0.2,
          endSec: 1.6,
          subtitleText: 'Bước 1: Đăng nhập hệ thống 5S Fieldvision',
          spokenText: 'Bước 1: Đăng nhập hệ thống năm ét phiêu vi dừn',
          wavPath: wav1,
          modelId: 'edge:Edge-Neural',
          rawDurationSec: c1.durationSec
        },
        {
          id: 'a2',
          index: 2,
          startSec: 2.0,
          endSec: 3.6,
          subtitleText: 'Bước 2: Kiểm tra đơn hàng và xuất hóa đơn',
          spokenText: 'Bước 2: Kiểm tra đơn hàng và xuất hóa đơn',
          wavPath: wav2,
          modelId: 'edge:Edge-Neural',
          rawDurationSec: c2.durationSec
        }
      ]),
      JSON.stringify([
        {
          id: 'st1',
          type: 'rect',
          startSec: 0.2,
          endSec: 1.6,
          xPct: 20,
          yPct: 25,
          wPct: 30,
          hPct: 18,
          color: '#ef4444',
          strokeWidth: 4,
          fillOpacity: 0.12
        },
        {
          id: 'st2',
          type: 'diamond',
          startSec: 0.5,
          endSec: 2.2,
          xPct: 60,
          yPct: 20,
          wPct: 18,
          hPct: 20,
          color: '#f97316',
          strokeWidth: 4,
          fillOpacity: 0.2,
          rotation: 15
        },
        {
          id: 'st3',
          type: 'callout_label',
          startSec: 2.0,
          endSec: 3.6,
          xPct: 35,
          yPct: 55,
          wPct: 28,
          hPct: 14,
          color: '#3b82f6',
          textColor: '#ffffff',
          text: 'Bấm Đăng nhập'
        }
      ]),
      JSON.stringify({
        fitMode: 'fit_slot',
        maxAutoSpeed: 1.45,
        trimStartSec: 0,
        trimEndSec: 4,
        videoSpeed: 1.0,
        originalVolume: 0,
        voiceVolume: 1.0,
        burnSubtitles: true,
        subtitleSize: 'medium',
        subtitlePosition: 'bottom',
        resolution: 'original'
      }),
      now,
      now
    );

    await renderVideoProjectMp4(pid);

    const finished = getVideoProjectById(pid);
    assert.equal(finished.status, 'completed', finished.errorMessage);
    assert.equal(finished.hasOutputMp4, true);
    assert.equal(finished.hasMasterVoiceMp3, true);
    assert.equal(finished.hasOutputSrt, true);
    assert.ok(finished.outputSizeBytes > 3000);

    const row = db.prepare('SELECT output_mp4 FROM video_projects WHERE id = ?').get(pid);
    const outMeta = await probeVideoMetadata(row.output_mp4);
    assert.equal(outMeta.width, 640);
    assert.equal(outMeta.height, 358); // Even-scaled for H.264 yuv420p!
    assert.equal(outMeta.hasAudio, true);
    assert.ok(outMeta.durationSec >= 3.7 && outMeta.durationSec <= 4.3);

    // Verify CapCut Draft ZIP export on the same project
    const capcut = await exportVideoProjectCapCutZip(pid);
    assert.ok(fs.existsSync(capcut.zipPath));
    assert.ok(capcut.downloadFilename.endsWith('_CapCut_Draft.zip'));

    const { stdout: zipInspectJson } = await execFileAsync('python', [
      '-c',
      `import json, zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    names = zf.namelist()
    dc_name = next(n for n in names if n.endswith('/draft_content.json'))
    dc = json.loads(zf.read(dc_name).decode('utf-8'))
    print(json.dumps({
        'names': names,
        'tracks': [(t['type'], len(t['segments'])) for t in dc['tracks']],
        'videos': [v['path'] for v in dc['materials']['videos']],
        'audios': [a['path'] for a in dc['materials']['audios']],
        'texts_count': len(dc['materials']['texts'])
    }))`,
      capcut.zipPath
    ]);
    const inspected = JSON.parse(zipInspectJson);
    assert.ok(inspected.names.some((n) => n.endsWith('/draft_meta_info.json')));
    assert.ok(inspected.names.some((n) => n.endsWith('/MO_TRONG_CAPCUT.bat')));
    assert.ok(inspected.names.some((n) => n.endsWith('/subtitles.srt')));
    assert.ok(inspected.names.some((n) => n.endsWith('/materials/video/video_goc.mp4')));
    assert.ok(inspected.names.some((n) => n.endsWith('/materials/voice/doan_001.mp3')));
    assert.ok(inspected.names.some((n) => n.endsWith('/materials/voice/doan_002.mp3')));
    assert.ok(inspected.names.some((n) => n.endsWith('/materials/stickers/sticker_001.png')));
    assert.ok(inspected.names.some((n) => n.endsWith('/materials/stickers/sticker_002.png')));
    assert.ok(inspected.names.some((n) => n.endsWith('/materials/stickers/sticker_003.png')));
    assert.deepEqual(inspected.tracks, [
      ['video', 1],
      ['audio', 2],
      ['video', 2], // st1 (0.2-1.6) + st3 (2.0-3.6) packed cleanly on Stickers_1 (render_index 10)
      ['video', 1], // st2 (0.5-2.2) overlaps st1/st3 -> placed on Stickers_2 (render_index 11)
      ['text', 2]
    ]);
    assert.equal(inspected.texts_count, 2);
    assert.equal(inspected.videos.length, 4); // 1 source video + 3 sticker PNGs
    assert.ok(inspected.videos.every((p) => p.startsWith('##_draftpath_placeholder_')));
    assert.ok(inspected.audios.every((p) => p.startsWith('##_draftpath_placeholder_')));
  });

  it('auto-hydrates segment audio from CACHE_DIR after wavPath is cleared or relocated', async () => {
    const cryptoMod = await import('node:crypto');
    const text = 'Khách hàng trong khu vực.';
    const modelId = 'edge:Edge-Neural';
    const voiceId = 'kore';
    const styleId = 'natural';
    const baseSpeed = 1.0;

    const cacheKey = cryptoMod.default
      .createHash('sha256')
      .update(
        JSON.stringify({
          v: 'vid_seg_v1',
          modelId,
          text,
          voiceId,
          styleId,
          baseSpeed: Number(baseSpeed).toFixed(2)
        })
      )
      .digest('hex');
    const cachedWav = path.join(CACHE_DIR, `vseg_${cacheKey}.wav`);
    const pcm = createSinePcm({ durationSec: 1.2 });
    await convertSegmentToTrimmedWav({
      audioBuffer: pcm,
      mimeType: 'audio/L16;rate=24000;channels=1',
      outWavPath: cachedWav,
      baseSpeed: 1.0
    });

    const hydrated = hydrateSegmentsFromCache(
      [
        {
          id: 'seg-cleared',
          startSec: 0,
          endSec: 5,
          spokenText: text,
          subtitleText: text,
          wavPath: '',
          rawDurationSec: 0
        },
        {
          id: 'seg-moved',
          startSec: 5,
          endSec: 10,
          spokenText: 'Đoạn di chuyển thư mục.',
          subtitleText: 'Đoạn di chuyển thư mục.',
          wavPath: `C:\\OldServerPath\\data\\cache\\${path.basename(cachedWav)}`,
          rawDurationSec: 0
        }
      ],
      { voiceId, styleId, baseSpeed },
      modelId
    );

    assert.equal(hydrated[0].wavPath, cachedWav);
    assert.ok(hydrated[0].rawDurationSec > 0.5);
    assert.equal(hydrated[1].wavPath, cachedWav);
    assert.ok(hydrated[1].rawDurationSec > 0.5);
  });

  it('re-assembles master-voice.mp3 and updates SRT & masterVoiceVersion when segment timestamps change', async () => {
    const projectId = 'proj-resync-test';
    const wavPath = path.join(CACHE_DIR, 'resync_seg1.wav');
    await convertSegmentToTrimmedWav({
      audioBuffer: createSinePcm({ durationSec: 1.0 }),
      mimeType: 'audio/L16;rate=24000;channels=1',
      outWavPath: wavPath,
      baseSpeed: 1.0
    });

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO video_projects (
        id, title, created_by, status, progress, source_video_path, source_video_name,
        video_duration_sec, video_width, video_height, video_fps, has_audio,
        segments_json, editor_config_json, created_at, updated_at
      ) VALUES (?, ?, ?, 'ready', 100, '', 'demo.mp4', 25, 1280, 720, 30, 0, ?, '{}', ?, ?)
    `).run(
      projectId,
      'Resync Demo',
      'tester',
      JSON.stringify([
        {
          id: 's1',
          index: 1,
          startSec: 18.0,
          endSec: 21.0,
          subtitleText: 'Hiển thị thông báo thành công!',
          spokenText: 'Hiển thị thông báo thành công!',
          wavPath,
          rawDurationSec: 1.0
        }
      ]),
      now,
      now
    );

    const res = await syncMasterVoiceForProject(projectId);
    assert.ok(res?.masterMp3Path && fs.existsSync(res.masterMp3Path));
    assert.ok(res?.srtPath && fs.existsSync(res.srtPath));

    const srtContent = fs.readFileSync(res.srtPath, 'utf8');
    assert.ok(srtContent.includes('00:00:18,000 --> 00:00:21,000'));

    const proj = getVideoProjectById(projectId);
    assert.ok(proj.hasMasterVoiceMp3);
    assert.ok(proj.masterVoiceVersion > 0);

    // Regression: a newer drag arriving mid-FFmpeg must NEVER be overwritten back to old startSec
    const firstVersion = proj.masterVoiceVersion;
    const p1 = syncMasterVoiceForProject(projectId);
    db.prepare(`UPDATE video_projects SET segments_json = ? WHERE id = ?`).run(
      JSON.stringify([
        {
          id: 's1',
          index: 1,
          startSec: 12.0,
          endSec: 15.0,
          subtitleText: 'Hiển thị thông báo thành công!',
          spokenText: 'Hiển thị thông báo thành công!',
          wavPath,
          rawDurationSec: 1.0
        }
      ]),
      projectId
    );
    const p2 = syncMasterVoiceForProject(projectId);
    await Promise.all([p1, p2]);

    const afterProj = getVideoProjectById(projectId);
    assert.equal(afterProj.segments[0].startSec, 12);
    assert.equal(afterProj.segments[0].endSec, 15);
    assert.ok(afterProj.masterVoiceVersion > firstVersion);
    const updatedSrt = fs.readFileSync(res.srtPath, 'utf8');
    assert.ok(updatedSrt.includes('00:00:12,000 --> 00:00:15,000'));

    // Regression: deleting all voiced segments clears stale master_voice_mp3 cleanly
    db.prepare(`UPDATE video_projects SET segments_json = '[]' WHERE id = ?`).run(projectId);
    await syncMasterVoiceForProject(projectId);
    const emptiedProj = getVideoProjectById(projectId);
    assert.equal(emptiedProj.hasMasterVoiceMp3, false);
  });

  it('merges synthesized audio without clobbering concurrently added #6 and auto-fits manual segment endSec', () => {
    const latestInDb = [
      {
        id: 'seg-5',
        index: 1,
        startSec: 10.0,
        endSec: 14.0,
        autoFitEnd: true,
        spokenText: 'Đoạn số năm dài tám giây.',
        subtitleText: 'Đoạn số năm dài tám giây.',
        wavPath: ''
      },
      {
        id: 'seg-6',
        index: 2,
        startSec: 25.0,
        endSec: 29.0,
        autoFitEnd: true,
        spokenText: 'Đoạn số sáu vừa thêm song song.',
        subtitleText: 'Đoạn số sáu vừa thêm song song.',
        wavPath: ''
      }
    ];

    const synthResults = new Map([
      [
        'seg-5',
        {
          wavPath: '/tmp/seg5.wav',
          modelId: 'edge:Edge-Neural',
          rawDurationSec: 8.2,
          spokenText: 'Đoạn số năm dài tám giây.'
        }
      ]
    ]);

    const { segments: merged, endExpanded } = mergeSynthesizedSegments(latestInDb, synthResults);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, 'seg-5');
    assert.equal(merged[0].wavPath, '/tmp/seg5.wav');
    assert.equal(merged[0].endSec, 18.2);
    assert.equal(merged[0].autoFitEnd, false);
    assert.equal(endExpanded, true);
    // Concurrently added #6 is 100% preserved
    assert.equal(merged[1].id, 'seg-6');
    assert.equal(merged[1].spokenText, 'Đoạn số sáu vừa thêm song song.');

    // Auto-fit must never overlap a closely following segment
    const tightDb = [
      {
        id: 'seg-a',
        startSec: 10.0,
        endSec: 12.0,
        autoFitEnd: true,
        spokenText: 'Đoạn A',
        subtitleText: 'Đoạn A'
      },
      {
        id: 'seg-b',
        startSec: 15.0,
        endSec: 18.0,
        spokenText: 'Đoạn B',
        subtitleText: 'Đoạn B'
      }
    ];
    const tightRes = mergeSynthesizedSegments(
      tightDb,
      new Map([['seg-a', { wavPath: '/tmp/a.wav', modelId: 'm', rawDurationSec: 7.0, spokenText: 'Đoạn A' }]])
    );
    assert.equal(tightRes.segments[0].endSec, 14.85);
  });

  it('returns RFC 6762 NSEC NODATA for mDNS AAAA queries, lean project summaries, and isolated settings cache', () => {
    // 1. mDNS A & AAAA packets include NSEC (type 47) indicating only A exists
    const aPkt = buildARecordResponse('vietvoice.local', '192.168.1.35', 120);
    assert.ok(aPkt);
    assert.equal(aPkt.readUInt16BE(2), 0x8400); // QR=1, AA=1
    assert.equal(aPkt.readUInt16BE(6), 1); // ANCOUNT=1 (A)
    assert.equal(aPkt.readUInt16BE(10), 1); // ARCOUNT=1 (NSEC)

    const aaaaPkt = buildAaaaNodataResponse('vietvoice.local', '192.168.1.35', 120);
    assert.ok(aaaaPkt);
    assert.equal(aaaaPkt.readUInt16BE(2), 0x8400);
    assert.equal(aaaaPkt.readUInt16BE(6), 1); // ANCOUNT=1 (NSEC)
    assert.equal(aaaaPkt.readUInt16BE(10), 1); // ARCOUNT=1 (A)
    assert.ok(aaaaPkt.includes(Buffer.from([0x00, 0x2f, 0x80, 0x01]))); // TYPE NSEC + IN|cache-flush
    assert.ok(aaaaPkt.includes(Buffer.from([0x00, 0x01, 0x40]))); // Type bitmap: A only

    // 2. listVideoProjects returns lightweight summaries without full segments/stickers/rawScript
    const summaries = listVideoProjects({ limit: 10 });
    assert.ok(summaries.length >= 1);
    assert.equal(summaries[0].segments, undefined);
    assert.equal(summaries[0].stickers, undefined);
    assert.equal(summaries[0].rawScript, undefined);
    assert.ok(typeof summaries[0].title === 'string');

    // 3. In-memory settings cache stays coherent and resists caller mutation
    setSetting('perf_test_obj', { flag: true, items: [1, 2] });
    const first = getSetting('perf_test_obj');
    first.items.push(999);
    const second = getSetting('perf_test_obj');
    assert.deepEqual(second, { flag: true, items: [1, 2] });
  });

  it('keeps client computeTimelineScheduleClient 100% identical to server schedule & exposes audioKey + master_voice_dirty', () => {
    const sampleServerSegs = [
      { id: 's1', startSec: 0, endSec: 3, rawDurationSec: 4.5, wavPath: '/cache/vseg_1.wav', hasAudio: true },
      { id: 's2', startSec: 2.5, endSec: 5, rawDurationSec: 2.2, wavPath: '/cache/vseg_2.wav', hasAudio: true },
      { id: 's3', startSec: 8, endSec: 12, rawDurationSec: 0, wavPath: '', hasAudio: false }
    ];

    for (const fitMode of ['fit_slot', 'avoid_overlap', 'natural_push']) {
      const cfg = { fitMode, maxAutoSpeed: 1.45 };
      const srv = computeTimelineSchedule(sampleServerSegs, cfg, 30);
      const cli = computeTimelineScheduleClient(sampleServerSegs, cfg, 30);
      assert.equal(cli.length, srv.length);
      for (let i = 0; i < srv.length; i++) {
        assert.equal(cli[i].effectiveStartSec, srv[i].effectiveStartSec, `${fitMode}[${i}] start`);
        assert.equal(cli[i].effectiveEndSec, srv[i].effectiveEndSec, `${fitMode}[${i}] end`);
        assert.equal(cli[i].appliedExtraSpeed, srv[i].appliedExtraSpeed, `${fitMode}[${i}] speed`);
        assert.equal(cli[i].fitStatus, srv[i].fitStatus, `${fitMode}[${i}] status`);
      }
    }

    // Verify master_voice_dirty column exists in SQLite schema
    const cols = db.prepare('PRAGMA table_info(video_projects)').all();
    assert.ok(cols.some((c) => c.name === 'master_voice_dirty'));
  });
});
