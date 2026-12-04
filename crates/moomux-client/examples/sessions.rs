use moomux_client::Endpoint;
use std::{env, error::Error};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    let endpoint = match args.as_slice() {
        #[cfg(unix)]
        [flag, path] if flag == "--socket" => Endpoint::Unix(path.into()),
        [flag, host, port] if flag == "--tcp" => Endpoint::Tcp {
            host: host.clone(),
            port: port.parse()?,
        },
        _ => return Err("usage: sessions --socket PATH | --tcp HOST PORT".into()),
    };
    let sessions = endpoint.sessions().await?;
    println!("{} sessions", sessions.len());
    for session in sessions {
        println!("{}\t{}\t{}", session.id, session.project, session.name);
    }
    Ok(())
}
