fn main() {
    // 版本号写在 ../package.json（tauri.conf.json 引用它）：改了就要重新编译，不然程序里还是旧版本号
    println!("cargo:rerun-if-changed=../package.json");
    tauri_build::build()
}
