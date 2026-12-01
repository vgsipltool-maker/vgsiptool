import json, sys, cv2, numpy as np
data = json.load(open(sys.argv[1])); bad = 0
det = cv2.QRCodeDetectorAruco()   # the classic detector misses some dense codes that this one (and phone scanners) read
for d in data:
    n = len(d['rows']); sc = 10; mg = 4
    img = np.full(((n + 2*mg)*sc, (n + 2*mg)*sc), 255, np.uint8)
    for y, r in enumerate(d['rows']):
        for x, c in enumerate(r):
            if c == '1': img[(y+mg)*sc:(y+mg+1)*sc, (x+mg)*sc:(x+mg+1)*sc] = 0
    txt, pts, _ = det.detectAndDecode(img)
    if txt != d['text']:
        bad += 1; print('MISMATCH v%d len=%d mask=%d got=%r' % (d['version'], len(d['text'].encode()), d['mask'], txt[:40]))
print('decoded OK: %d / %d' % (len(data) - bad, len(data)))
sys.exit(1 if bad else 0)
