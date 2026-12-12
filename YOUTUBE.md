# YOUTUBE.md - YouTube Upload Details

## Video File
**Local Path**: `demo.mp4` (generated from `DEMO_SCRIPT.md`)
**Format**: MP4, H.264, 1080p, < 3 minutes
**Captions**: Burned-in + separate `.srt` file

---

## YouTube Metadata

### Title
**QNX Real-Time Latency Lab: Deterministic Scheduling in 2:45**

### Description
```
Watch QNX 8.0's deterministic real-time capabilities measured live — scheduling latency, interrupt latency, message passing, priority inheritance, and adaptive partitioning — all with reproducible numbers.

🔬 WHAT YOU'LL SEE:
• Scheduling latency: 2.3µs mean, 4.1µs P99, 8.7µs max (under APS load)
• Interrupt latency: 1.2µs mean, 3.4µs max
• Message passing: 0.65µs (0B) to 2.1µs (64KB) round-trip
• Priority inheritance: Bounded blocking in mutex + IPC
• Adaptive partitioning: Critical partition isolated from best-effort load

🛠 QNX TECHNOLOGIES DEMONSTRATED:
• Microkernel message passing (MsgSend/MsgReceive/MsgReply)
• Priority inheritance (mutex + IPC automatic PI)
• Adaptive Partitioning Scheduler (APS) with bankruptcy handling
• High-resolution timers (ClockCycles() sub-ns resolution)
• Resource Manager framework (/dev/latency)
• SMP thread affinity (ThreadCtl)

📁 OPEN SOURCE:
GitHub: https://github.com/MirzaAliAkbar/qnx-realtime-latency-lab
Codelab: Measuring Real-Time Scheduling Latency on QNX 8.0 (7 steps)
License: MIT

🏆 QNX GLOBAL HACKATHON 2026 ENTRY
Category: Low-level Software
QNX SDP: 8.0 | Target: QEMU x86_64 | Toolchain: QCC (GCC 11.2+)

#QNX #RealTime #EmbeddedSystems #Microkernel #DeterministicComputing #Hackathon
```

### Tags
```
QNX, real-time, microkernel, deterministic, scheduling, latency, embedded, hackathon, QNX8, adaptive partitioning, priority inheritance, message passing, RTOS, safety-critical, automotive, robotics, medical devices
```

### Category
**Science & Technology**

### Visibility
**Public** (required for hackathon)

### License
**Standard YouTube License** (or Creative Commons Attribution)

### Playlist
Create: "QNX Hackathon 2026"

### Thumbnail
**File**: `thumbnail.png` (1280x720)
**Design**: QNX green theme, "2.3µs Scheduling Latency" text, dashboard screenshot

### End Screen
- Link to GitHub repository
- Link to codelab gist
- Subscribe button

### Cards
- At 0:30: Link to GitHub repo
- At 1:30: Link to codelab
- At 2:30: Subscribe

---

## Upload Process

### Option 1: Manual Upload (Recommended)
1. Go to https://studio.youtube.com
2. Click **Create** → **Upload videos**
3. Select `demo.mp4`
4. Fill in metadata above
5. Upload thumbnail
6. Add captions (upload `.srt` file)
7. Set visibility to **Public**
8. Publish

### Option 2: Automated Upload (if OAuth configured)

```bash
# Run after setting up Google Cloud OAuth (see PENDING_SETUP.md)
cd /home/ali/qnx-hackathon
python3 upload_youtube.py
```

**upload_youtube.py:**
```python
#!/usr/bin/env python3
import os, pickle, google.auth.transport.requests
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

SCOPES = ['https://www.googleapis.com/auth/youtube.upload']

def get_credentials():
    creds = None
    if os.path.exists('youtube_token.pickle'):
        with open('youtube_token.pickle', 'rb') as f:
            creds = pickle.load(f)
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(google.auth.transport.requests.Request())
        else:
            flow = InstalledAppFlow.from_client_secrets_file('youtube_credentials.json', SCOPES)
            creds = flow.run_local_server(port=0)
        with open('youtube_token.pickle', 'wb') as f:
            pickle.dump(creds, f)
    return creds

def upload_video():
    creds = get_credentials()
    youtube = build('youtube', 'v3', credentials=creds)
    
    body = {
        'snippet': {
            'title': 'QNX Real-Time Latency Lab: Deterministic Scheduling in 2:45',
            'description': open('YOUTUBE_DESCRIPTION.txt').read(),
            'tags': ['QNX', 'real-time', 'microkernel', 'deterministic', 'scheduling', 'latency', 'embedded', 'hackathon'],
            'categoryId': '28'  # Science & Technology
        },
        'status': {
            'privacyStatus': 'public',
            'selfDeclaredMadeForKids': False
        }
    }
    
    media = MediaFileUpload('demo.mp4', chunksize=-1, resumable=True)
    request = youtube.videos().insert(part='snippet,status', body=body, media_body=media)
    
    response = None
    while response is None:
        status, response = request.next_chunk()
        if status:
            print(f"Uploaded {int(status.progress() * 100)}%")
    
    video_id = response['id']
    print(f"Video uploaded: https://youtube.com/watch?v={video_id}")
    
    # Set thumbnail
    youtube.thumbnails().set(videoId=video_id, media_body=MediaFileUpload('thumbnail.png')).execute()
    
    return video_id

if __name__ == '__main__':
    upload_video()
```

---

## Post-Upload

1. **Copy video URL** to `SUBMISSION.md`
2. **Verify captions** are showing correctly
3. **Check analytics** after 24h for any issues
4. **Share** on social media with #QNXHackathon

---

## Backup Plan

If YouTube upload fails:
- Keep `demo.mp4` in repo (GitHub releases)
- Provide direct download link in submission
- Embed in GitHub README with `<video>` tag