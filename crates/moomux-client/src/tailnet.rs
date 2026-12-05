//! A computer is reached only through Tailscale. Loopback (a local core, test
//! fixtures) is the one exception.
//!
//! The kernel's route decides the path, so the rule asks the kernel: a UDP
//! `connect` to the destination sends nothing and reveals the source address
//! the route would use. A Tailscale source address means the route runs
//! through the tailnet interface; anything else means Tailscale is off or the
//! destination is not on the tailnet. The TCP socket is then bound to that
//! source address, so it cannot be re-routed or outlive the interface.
//! This needs no interface list, so one code path serves every platform.
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};

/// 100.64.0.0/10 or fd7a:115c:a1e0::/48.
pub(crate) fn is_tailnet(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]),
        IpAddr::V6(v6) => v6.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

/// The Android emulator's alias for the host's loopback. Debug builds only:
/// the emulator smoke tests reach their disposable listener through it.
fn emulator_host(ip: IpAddr) -> bool {
    cfg!(debug_assertions) && ip == IpAddr::V4(Ipv4Addr::new(10, 0, 2, 2))
}

fn not_connected() -> io::Error {
    io::Error::new(
        io::ErrorKind::NotConnected,
        "Tailscale is not connected on this device",
    )
}

/// `Ok(None)`: connect directly. `Ok(Some(source))`: bind to `source` first.
/// `source` is what the route probe returned for `dest`.
pub(crate) fn plan(
    dest: IpAddr,
    source: impl FnOnce() -> io::Result<IpAddr>,
) -> io::Result<Option<IpAddr>> {
    if dest.is_loopback() || emulator_host(dest) {
        return Ok(None);
    }
    if !is_tailnet(dest) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{dest} is not a Tailscale address; Moomux only connects through Tailscale"),
        ));
    }
    match source() {
        Ok(src) if is_tailnet(src) => Ok(Some(src)),
        _ => Err(not_connected()),
    }
}

/// The source address the kernel would pick for `dest`.
pub(crate) fn route_source(dest: IpAddr) -> io::Result<IpAddr> {
    let any: IpAddr = if dest.is_ipv4() {
        Ipv4Addr::UNSPECIFIED.into()
    } else {
        std::net::Ipv6Addr::UNSPECIFIED.into()
    };
    let probe = UdpSocket::bind((any, 0))?;
    probe.connect(SocketAddr::new(dest, 9))?;
    Ok(probe.local_addr()?.ip())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }
    fn no_probe() -> io::Result<IpAddr> {
        panic!("loopback and refused addresses must not probe")
    }

    #[test]
    fn tailscale_ranges() {
        for yes in [
            "100.64.0.1",
            "100.127.255.254",
            "fd7a:115c:a1e0::1",
            "fd7a:115c:a1e0:ab12::7",
            "::ffff:100.64.0.1",
        ] {
            assert!(is_tailnet(ip(yes)), "{yes}");
        }
        for no in [
            "100.63.255.255",
            "100.128.0.1",
            "192.168.1.5",
            "8.8.8.8",
            "fd7a:115c:a1e1::1",
            "fe80::1",
            "::1",
        ] {
            assert!(!is_tailnet(ip(no)), "{no}");
        }
    }

    #[test]
    fn loopback_connects_directly() {
        assert_eq!(plan(ip("127.0.0.1"), no_probe).unwrap(), None);
        assert_eq!(plan(ip("::1"), no_probe).unwrap(), None);
    }

    #[test]
    fn lan_and_public_addresses_are_refused() {
        for addr in [
            "192.168.1.5",
            "10.0.0.7",
            "8.8.8.8",
            "2001:db8::1",
            "fd00::1",
        ] {
            let err = plan(ip(addr), no_probe).unwrap_err();
            assert_eq!(err.kind(), io::ErrorKind::PermissionDenied, "{addr}");
        }
    }

    #[test]
    fn tailnet_destination_binds_to_the_tailnet_source() {
        assert_eq!(
            plan(ip("100.64.0.9"), || Ok(ip("100.64.0.1"))).unwrap(),
            Some(ip("100.64.0.1"))
        );
        assert_eq!(
            plan(ip("fd7a:115c:a1e0::9"), || Ok(ip("fd7a:115c:a1e0::1"))).unwrap(),
            Some(ip("fd7a:115c:a1e0::1"))
        );
    }

    #[test]
    fn route_off_the_tailnet_means_tailscale_is_not_connected() {
        let off = [
            Ok(ip("192.168.1.20")),
            Ok(ip("fe80::1")),
            Err(io::Error::other("network is unreachable")),
        ];
        for source in off {
            let err = plan(ip("100.64.0.9"), || source).unwrap_err();
            assert_eq!(err.to_string(), "Tailscale is not connected on this device");
        }
    }

    #[test]
    fn emulator_host_is_allowed_in_debug_builds_only() {
        assert_eq!(
            plan(ip("10.0.2.2"), no_probe).is_ok(),
            cfg!(debug_assertions)
        );
    }

    #[test]
    fn route_probe_to_loopback_returns_loopback() {
        assert!(route_source(ip("127.0.0.1")).unwrap().is_loopback());
    }
}
