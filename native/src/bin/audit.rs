use chrono::Utc;
use purofutbol_native::{
    hls, model, net,
    player::{Player, State},
    relay::Relay,
    resolve::{self, Playback, Resolver, Verdict},
    schedule,
};
use std::{
    process::{Command, ExitCode, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> net::Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let resolver = Resolver::default();
    if args.iter().any(|arg| arg == "--demo") {
        return demo(resolver.verify(&hls::demo_signal()));
    }
    if args.iter().any(|arg| arg == "--tnt") {
        let mut primary = None;
        for signal in resolve::saved_channels() {
            let verdict = resolver.verify(&signal);
            println!("{} · {}", signal.label, verdict.name());
            if let Verdict::Ready(playback) = verdict {
                if primary.is_none() {
                    primary = Some((signal.label, playback));
                }
            }
        }
        let (title, playback) = primary.ok_or("Ninguna señal TNT Sports respondió")?;
        return if args.iter().any(|arg| arg == "--play-live") {
            watch(&playback, &title)
        } else {
            Ok(())
        };
    }

    let now = Utc::now();
    let mut agenda = schedule::live(now);
    agenda
        .events
        .sort_by_key(|event| std::cmp::Reverse(event.declared + event.signals.len()));
    println!(
        "Agenda en vivo: {} eventos. Fuentes caídas: {}",
        agenda.events.len(),
        if agenda.unavailable.is_empty() {
            "ninguna".into()
        } else {
            agenda.unavailable.join(", ")
        }
    );
    let mut signals = Vec::new();
    let events: Vec<_> = agenda
        .events
        .iter()
        .map(|event| {
            let start = signals.len();
            signals.extend(resolve::signals(event));
            (event, start..signals.len())
        })
        .collect();
    let verdicts = Mutex::new(vec![Verdict::Pending; signals.len()]);
    resolver.run(&signals, |index, verdict| {
        verdicts.lock().unwrap()[index] = verdict;
        true
    });
    let verdicts = verdicts.into_inner().unwrap();
    println!("| Evento | Referencias | Señales | Resueltas | WebView | Muertas | No soportadas |");
    println!("|---|---:|---:|---:|---:|---:|---:|");
    for (event, indices) in &events {
        let found = event.declared + event.signals.len();
        if found == 0 {
            continue;
        }
        let results = &verdicts[indices.clone()];
        let ready = results
            .iter()
            .filter(|v| matches!(v, Verdict::Ready(_)))
            .count();
        let dead = results
            .iter()
            .filter(|v| matches!(v, Verdict::Dead))
            .count();
        let browser = results
            .iter()
            .filter(|v| matches!(v, Verdict::Browser(_)))
            .count();
        // Un registro anterior puede contener el recuento sin las URLs originales.
        let unsupported = results
            .iter()
            .filter(|v| matches!(v, Verdict::Unsupported(_)))
            .count()
            + event.declared.saturating_sub(event.references.len());
        println!(
            "| {} | {found} | {} | {ready} | {browser} | {dead} | {unsupported} |",
            event.title.replace('|', "/"),
            ready + browser + dead + unsupported
        );
    }
    println!("Registro: {}", resolve::log_path().display());
    if args.iter().any(|arg| arg == "--play-live") {
        let mut tried = std::collections::HashSet::new();
        events_to_play(events, now)
            .into_iter()
            .flat_map(|(event, indices)| indices.map(move |index| (event, index)))
            .find_map(|(event, index)| {
                let Verdict::Ready(playback) = &verdicts[index] else {
                    return None;
                };
                if !tried.insert((&playback.url, &playback.access)) {
                    return None;
                }
                match watch(playback, &event.title) {
                    Ok(()) => Some(()),
                    Err(error) => {
                        eprintln!("Señal descartada para {}. {error}", event.title);
                        None
                    }
                }
            })
            .ok_or("Ningún evento sostuvo 60 s de FFplay con audio")?;
    }
    demo(resolver.verify(&hls::demo_signal()))
}

fn events_to_play(
    mut events: Vec<(&model::Event, std::ops::Range<usize>)>,
    now: chrono::DateTime<Utc>,
) -> Vec<(&model::Event, std::ops::Range<usize>)> {
    events.sort_by_key(|(event, _)| {
        (
            !event.live_hint,
            event
                .starts_at
                .signed_duration_since(now)
                .num_seconds()
                .unsigned_abs(),
        )
    });
    events
}

fn watch(playback: &Playback, title: &str) -> net::Result<()> {
    let mut player = Player::open(playback, title)?;
    let started = Instant::now();
    let mut playing_since = None;
    loop {
        match player.poll() {
            State::Running(progress)
                if progress.audio && progress.last_update.elapsed() < Duration::from_secs(2) =>
            {
                let since = playing_since.get_or_insert_with(Instant::now);
                if since.elapsed() >= Duration::from_secs(60) {
                    println!("FFplay: {title}, 60 s continuos con reloj de audio.");
                    return Ok(());
                }
            }
            State::Running(_) => {
                playing_since = None;
                if started.elapsed() >= Duration::from_secs(12) {
                    return Err("Sin avance continuo de audio".into());
                }
            }
            State::Failed(error) => return Err(error),
            State::Finished => return Err("FFplay terminó antes de 60 s".into()),
        }
        if started.elapsed() >= Duration::from_secs(80) {
            return Err("Tiempo agotado al comprobar la reproducción".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
}

fn demo(verdict: Verdict) -> net::Result<()> {
    let Verdict::Ready(playback) = verdict else {
        return Err("La muestra HLS no se pudo validar".into());
    };
    let relay = Relay::start()?;
    let local = relay.register(&playback)?;
    let log_level = if std::env::var_os("PUROFUTBOL_AUDIT_VERBOSE").is_some() {
        "debug"
    } else {
        "error"
    };
    let mut player = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-v",
            log_level,
            "-nostdin",
            "-protocol_whitelist",
            "http,tcp",
            "-allowed_extensions",
            "ALL",
            "-extension_picky",
            "0",
            "-rw_timeout",
            "9000000",
            "-i",
            &local,
            "-t",
            "2",
            "-map",
            "0:v:0",
            "-progress",
            "pipe:1",
            "-f",
            "null",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|error| format!("No se encontró FFmpeg: {error}"))?;
    let started = Instant::now();
    while player
        .try_wait()
        .map_err(|error| error.to_string())?
        .is_none()
    {
        if started.elapsed() >= Duration::from_secs(30) {
            let _ = player.kill();
            let _ = player.wait();
            return Err("Tiempo agotado al decodificar la muestra".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
    let output = player
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    let payload = String::from_utf8_lossy(&output.stdout);
    let frames = payload
        .lines()
        .filter_map(|line| line.strip_prefix("frame="))
        .filter_map(|value| value.trim().parse::<usize>().ok())
        .max()
        .unwrap_or(0);
    if !output.status.success() || frames == 0 {
        return Err("FFmpeg no decodificó cuadros a través del relay".into());
    }
    println!("FFmpeg: {frames} cuadros de la muestra HLS decodificados por el relay localhost.");
    Ok(())
}
