use serde::{Deserialize, Serialize};

fn default_close_action() -> String {
    "tray".to_string()
}

fn default_terminal_mode() -> String {
    "new_tab".to_string()
}

fn default_shell() -> String {
    "auto".to_string()
}

fn default_auto_refresh() -> bool {
    true
}

fn default_theme() -> String {
    "liquid".to_string()
}

fn default_font_size() -> u8 {
    14
}

fn default_proxy_enabled() -> bool {
    false
}

fn default_proxy_url() -> String {
    "http://127.0.0.1:7890".to_string()
}

fn default_no_proxy() -> String {
    "localhost,127.0.0.1,::1".to_string()
}

fn default_boot_anim_enabled() -> bool {
    true
}

fn default_live_bg_enabled() -> bool {
    true
}

fn default_bg_opacity() -> u8 {
    28
}

fn default_boot_duration_ms() -> u32 {
    2000
}

fn default_low_resource_mode() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_close_action")]
    pub close_action: String, // "tray" | "exit"
    #[serde(default = "default_terminal_mode")]
    pub terminal_mode: String, // "new_tab" | "new_window"
    #[serde(default = "default_shell")]
    pub shell: String, // "auto" | "pwsh" | "powershell" | "cmd"
    #[serde(default = "default_auto_refresh")]
    pub auto_refresh: bool,
    #[serde(default = "default_theme")]
    pub theme: String, // "sky" | "liquid" | "oled" | "frost" | "nord" | "amber"
    #[serde(default = "default_font_size")]
    pub font_size: u8, // 12..=18
    #[serde(default = "default_proxy_enabled")]
    pub proxy_enabled: bool,
    #[serde(default = "default_proxy_url")]
    pub proxy_url: String,
    #[serde(default = "default_no_proxy")]
    pub no_proxy: String,
    #[serde(default = "default_boot_anim_enabled")]
    pub boot_anim_enabled: bool,
    #[serde(default = "default_live_bg_enabled")]
    pub live_bg_enabled: bool,
    #[serde(default = "default_bg_opacity")]
    pub bg_opacity: u8, // 0..=60
    #[serde(default = "default_boot_duration_ms")]
    pub boot_duration_ms: u32, // 500..=10000
    #[serde(default)]
    pub intro_video_path: String,
    #[serde(default)]
    pub loop_video_path: String,
    #[serde(default = "default_low_resource_mode")]
    pub low_resource_mode: bool,
    #[serde(default)]
    pub wallpaper_image_path: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            close_action: default_close_action(),
            terminal_mode: default_terminal_mode(),
            shell: default_shell(),
            auto_refresh: default_auto_refresh(),
            theme: default_theme(),
            font_size: default_font_size(),
            proxy_enabled: default_proxy_enabled(),
            proxy_url: default_proxy_url(),
            no_proxy: default_no_proxy(),
            boot_anim_enabled: default_boot_anim_enabled(),
            live_bg_enabled: default_live_bg_enabled(),
            bg_opacity: default_bg_opacity(),
            boot_duration_ms: default_boot_duration_ms(),
            intro_video_path: String::new(),
            loop_video_path: String::new(),
            low_resource_mode: true,
            wallpaper_image_path: String::new(),
        }
    }
}

impl AppSettings {
    pub fn sanitize(self) -> Self {
        let font_size = self.font_size.clamp(12, 18);
        Self {
            close_action: if self.close_action == "exit" {
                "exit".to_string()
            } else {
                "tray".to_string()
            },
            terminal_mode: if self.terminal_mode == "new_window" {
                "new_window".to_string()
            } else {
                "new_tab".to_string()
            },
            shell: match self.shell.as_str() {
                "pwsh" | "powershell" | "cmd" => self.shell,
                _ => "auto".to_string(),
            },
            auto_refresh: self.auto_refresh,
            theme: match self.theme.as_str() {
                "sky" | "oled" | "frost" | "nord" | "amber" => self.theme,
                _ => "liquid".to_string(),
            },
            font_size,
            proxy_enabled: self.proxy_enabled,
            proxy_url: self.proxy_url.trim().to_string(),
            no_proxy: self.no_proxy.trim().to_string(),
            boot_anim_enabled: self.boot_anim_enabled,
            live_bg_enabled: self.live_bg_enabled,
            bg_opacity: self.bg_opacity.min(60),
            boot_duration_ms: self.boot_duration_ms.clamp(500, 10000),
            intro_video_path: self.intro_video_path.trim().to_string(),
            loop_video_path: self.loop_video_path.trim().to_string(),
            low_resource_mode: true,
            wallpaper_image_path: self.wallpaper_image_path.trim().to_string(),
        }
    }
}
