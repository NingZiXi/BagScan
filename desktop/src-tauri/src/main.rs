// 发布版不弹命令行窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    bagscan_desktop_lib::run()
}
