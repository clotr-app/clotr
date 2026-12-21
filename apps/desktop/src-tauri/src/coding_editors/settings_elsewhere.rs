//! Whether Claude Code uses a different settings folder.

pub fn claude_config_dir_set(mut is_present: impl FnMut(&str) -> bool) -> bool {
    is_present("CLAUDE_CONFIG_DIR")
}

pub fn from_environment() -> bool {
    claude_config_dir_set(|name| std::env::var_os(name).is_some() || registry_value_is_present(name))
}

#[cfg(windows)]
fn registry_value_is_present(name: &str) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_ANY};

    let key = r"Environment".encode_utf16().chain(std::iter::once(0)).collect::<Vec<_>>();
    let value = name.encode_utf16().chain(std::iter::once(0)).collect::<Vec<_>>();
    let mut size = 0;
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(key.as_ptr()),
            PCWSTR(value.as_ptr()),
            RRF_RT_ANY,
            None,
            None,
            Some(&mut size),
        )
        .is_ok()
    }
}

#[cfg(not(windows))]
fn registry_value_is_present(_: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_only_if_claude_config_dir_is_present() {
        let mut names = Vec::new();
        assert!(claude_config_dir_set(|name| {
            names.push(name.to_string());
            name == "CLAUDE_CONFIG_DIR"
        }));
        assert_eq!(names, ["CLAUDE_CONFIG_DIR"]);
    }
}
