//! WebRTC peer setup. Codec registration, pre-negotiated command channel
//! (SCTP id 0, empty label) and sample-track plumbing follow the patterns
//! proven in freefall-ref/src/bin/freefall-rtc/peer.rs against the same
//! service, so this file mirrors that module's API usage verbatim.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use async_trait::async_trait;
use bytes::Bytes;
use rtc::data_channel::RTCDataChannelInit;
use rtc::media::Sample;
use rtc::media_stream::MediaStreamTrack;
use rtc::peer_connection::configuration::media_engine::{MIME_TYPE_H264, MIME_TYPE_OPUS};
use rtc::rtp_transceiver::rtp_sender::{
    RTCRtpCodec, RTCRtpCodecParameters, RTCRtpCodingParameters, RTCRtpEncodingParameters,
    RtpCodecKind,
};
use rtc::rtp_transceiver::{PayloadType, RTCRtpTransceiverDirection, RTCRtpTransceiverInit};
use tokio::sync::{OnceCell, watch};
use uuid::Uuid;
use webrtc::media_stream::track_local::TrackLocal;
use webrtc::media_stream::track_local::static_sample::TrackLocalStaticSample;
use webrtc::media_stream::track_remote::TrackRemote;
use webrtc::peer_connection::{
    MediaEngine, PeerConnection, PeerConnectionBuilder, PeerConnectionEventHandler,
    RTCIceConnectionState, RTCIceGatheringState, RTCPeerConnectionState, Registry,
    SettingEngine, register_default_interceptors,
};
use webrtc::rtp_transceiver::RtpSender;

pub type Peer = Arc<dyn PeerConnection>;

/// Every local interface. TCP listeners let the agent dial remote passive
/// ICE-TCP candidates, same as freefall.
pub const ANY_ADDRS: [&str; 2] = ["0.0.0.0:0", "[::]:0"];

pub fn opus() -> RTCRtpCodec {
    RTCRtpCodec {
        mime_type: MIME_TYPE_OPUS.into(),
        clock_rate: 48_000,
        channels: 2,
        sdp_fmtp_line: "minptime=10;useinbandfec=1".into(),
        rtcp_feedback: vec![],
    }
}

pub fn h264() -> RTCRtpCodec {
    RTCRtpCodec {
        mime_type: MIME_TYPE_H264.into(),
        clock_rate: 90_000,
        channels: 0,
        sdp_fmtp_line: "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f"
            .into(),
        rtcp_feedback: vec![],
    }
}

/// The command channel behind transport.dcid = 0.
pub fn command_channel() -> RTCDataChannelInit {
    RTCDataChannelInit {
        negotiated: Some(0),
        ordered: true,
        ..Default::default()
    }
}

pub async fn build(
    settings: SettingEngine,
    handler: Arc<dyn PeerConnectionEventHandler>,
    udp: &[&str],
    tcp: &[&str],
) -> Result<Peer> {
    let mut media = MediaEngine::default();
    for (kind, payload_type, rtp_codec) in [
        (RtpCodecKind::Audio, 111, opus()),
        (RtpCodecKind::Video, 102, h264()),
    ] {
        media.register_codec(
            RTCRtpCodecParameters {
                rtp_codec,
                payload_type,
            },
            kind,
        )?;
    }
    let registry = register_default_interceptors(Registry::new(), &mut media)?;
    let owned =
        |addrs: &[&str]| -> Vec<String> { addrs.iter().map(|addr| (*addr).to_owned()).collect() };
    let pc = PeerConnectionBuilder::new()
        .with_media_engine(media)
        .with_interceptor_registry(registry)
        .with_setting_engine(settings)
        .with_handler(handler)
        .with_udp_addrs(owned(udp))
        .with_tcp_addrs(owned(tcp))
        .build()
        .await?;
    Ok(Arc::new(pc))
}

type Emit = Box<dyn Fn(String) + Send + Sync>;

/// Minimal peer-event sink: ICE-gathering completion (to know when the
/// offer is ready) and connection state (to gate video writes).
pub struct Events {
    emit: Emit,
    pub offer_sent: AtomicBool,
    state: watch::Sender<RTCPeerConnectionState>,
    gathering: watch::Sender<RTCIceGatheringState>,
}

impl Events {
    pub fn new(emit: impl Fn(String) + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self {
            emit: Box::new(emit),
            offer_sent: AtomicBool::new(false),
            state: watch::Sender::new(RTCPeerConnectionState::New),
            gathering: watch::Sender::new(RTCIceGatheringState::New),
        })
    }

    pub fn mark_offer_sent(&self) {
        self.offer_sent.store(true, Ordering::Release);
    }

    fn emit_after_offer(&self, msg: String) {
        if self.offer_sent.load(Ordering::Acquire) {
            (self.emit)(msg);
        }
    }

    pub fn connected(&self) -> bool {
        *self.state.borrow() == RTCPeerConnectionState::Connected
    }

    pub async fn gathered(&self) {
        let mut g = self.gathering.subscribe();
        let _ = g
            .wait_for(|s| *s == RTCIceGatheringState::Complete)
            .await;
    }
}

#[async_trait]
impl PeerConnectionEventHandler for Events {
    async fn on_track(&self, track: Arc<dyn TrackRemote>) {
        // Incoming-voice diagnostics: a voice session answers by talking
        // back over RTP, not on the data channel. If the model replies and
        // we never play it, the run looks dead while the conversation is
        // actually alive. Count packets so we can tell the two apart.
        if track.kind().await == RtpCodecKind::Audio {
            tokio::spawn(async move {
                use webrtc::media_stream::track_remote::TrackRemoteEvent;
                let mut pkts: u64 = 0;
                let mut bytes: u64 = 0;
                let mut window = Instant::now();
                loop {
                    match track.poll().await {
                        Some(TrackRemoteEvent::OnRtpPacket(pkt)) => {
                            pkts += 1;
                            bytes += pkt.payload.len() as u64;
                        }
                        Some(_) => {}
                        None => break,
                    }
                    if window.elapsed() >= Duration::from_secs(5) {
                        eprintln!("[voice-in] pkts={pkts} bytes={bytes}");
                        pkts = 0;
                        bytes = 0;
                        window = Instant::now();
                    }
                }
            });
        }
    }

    async fn on_ice_gathering_state_change(&self, state: RTCIceGatheringState) {
        self.gathering.send_replace(state);
    }

    async fn on_ice_connection_state_change(&self, state: RTCIceConnectionState) {
        self.emit_after_offer(format!("[rtc] ice {state}"));
    }

    async fn on_connection_state_change(&self, state: RTCPeerConnectionState) {
        self.state.send_replace(state);
        self.emit_after_offer(format!("[rtc] {state}"));
    }
}

/// A local track written with encoded samples on its own SSRC.
/// Shape mirrors freefall's SampleTrack.
pub struct SampleTrack {
    ssrc: u32,
    track: Arc<TrackLocalStaticSample>,
    sender: Arc<dyn RtpSender>,
    payload_type: OnceCell<PayloadType>,
}

impl SampleTrack {
    pub async fn add(
        pc: &Peer,
        codec: RTCRtpCodec,
        id: &str,
        direction: RTCRtpTransceiverDirection,
    ) -> Result<Arc<Self>> {
        let kind = if codec.mime_type.starts_with("audio/") {
            RtpCodecKind::Audio
        } else {
            RtpCodecKind::Video
        };
        let ssrc = rand_ssrc();
        let track = Arc::new(TrackLocalStaticSample::new(
            Instant::now(),
            MediaStreamTrack::new(
                "skyreverse".to_owned(),
                id.to_owned(),
                id.to_owned(),
                kind,
                vec![RTCRtpEncodingParameters {
                    rtp_coding_parameters: RTCRtpCodingParameters {
                        ssrc: Some(ssrc),
                        ..Default::default()
                    },
                    codec,
                    ..Default::default()
                }],
            ),
        )?);
        let transceiver = pc
            .add_transceiver_from_track(
                Arc::clone(&track) as Arc<dyn TrackLocal>,
                Some(RTCRtpTransceiverInit {
                    direction,
                    streams: vec![],
                    send_encodings: vec![],
                }),
            )
            .await?;
        let sender = transceiver
            .sender()
            .await?
            .context("transceiver without a sender")?;
        Ok(Arc::new(Self {
            ssrc,
            track,
            sender,
            payload_type: OnceCell::new(),
        }))
    }

    pub async fn write(&self, data: Bytes, duration: Duration) -> Result<()> {
        let payload_type = *self
            .payload_type
            .get_or_try_init(|| async {
                self.sender
                    .get_parameters()
                    .await?
                    .rtp_parameters
                    .codecs
                    .first()
                    .map(|codec| codec.payload_type)
                    .context("sender has no negotiated codec")
            })
            .await?;
        let sample = Sample {
            data,
            duration,
            ..Sample::new(Instant::now())
        };
        self.track
            .write_sample(self.ssrc, payload_type, &sample, &[])
            .await?;
        Ok(())
    }
}

fn rand_ssrc() -> u32 {
    let bytes = *Uuid::new_v4().as_bytes();
    u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}
