use std::{fs, io::Read, path::Path};

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const TOTAL_LIMIT: u64 = 32 * 1024 * 1024;

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Junctions also have FILE_ATTRIBUTE_REPARSE_POINT.
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}

fn valid_period(name: &str) -> bool {
    fn valid_date(day: &str) -> bool {
        if day.len() != 8 || !day.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
        let year = day[..4].parse::<u32>().unwrap();
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let last = match &day[4..6] {
            "02" if leap => 29,
            "02" => 28,
            "04" | "06" | "09" | "11" => 30,
            "01" | "03" | "05" | "07" | "08" | "10" | "12" => 31,
            _ => return false,
        };
        year > 0 && (1..=last).contains(&day[6..].parse::<u32>().unwrap())
    }
    name.split_once('-')
        .is_some_and(|(start, end)| valid_date(start) && valid_date(end) && start <= end)
}

pub fn list(root: &Path) -> Result<Vec<(String, String)>, String> {
    let mut books = Vec::new();
    let mut remaining = TOTAL_LIMIT;
    let unreadable = |_: std::io::Error| "无法读取自动导入目录，请检查文件及访问权限。".to_owned();
    match fs::symlink_metadata(root) {
        Ok(meta) if !meta.is_dir() || linked(&meta) => return Ok(books),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(books),
        Err(error) => return Err(unreadable(error)),
        Ok(_) => {}
    }
    for period in fs::read_dir(root).map_err(unreadable)? {
        let period = period.map_err(unreadable)?;
        let Ok(folder) = period.file_name().into_string() else {
            continue;
        };
        if !valid_period(&folder) {
            continue;
        }
        let meta = period.metadata().map_err(unreadable)?;
        if !meta.is_dir() || linked(&meta) {
            continue;
        }
        for entry in fs::read_dir(period.path()).map_err(unreadable)? {
            let file = entry.map_err(unreadable)?;
            let Ok(name) = file.file_name().into_string() else {
                continue;
            };
            // 旧版不支持月付原价和购买日更正，使用独立前缀让旧版跳过。
            if !name
                .strip_prefix("Koin自动导入_")
                .or_else(|| name.strip_prefix("Koin自动导入月付_"))
                .and_then(|s| s.strip_suffix(".json"))
                .is_some_and(|s| !s.trim().is_empty())
            {
                continue;
            }
            let meta = file.metadata().map_err(unreadable)?;
            if !meta.is_file() || linked(&meta) {
                continue;
            }
            let limit = remaining.min(FILE_LIMIT);
            let mut content = String::new();
            fs::File::open(file.path())
                .and_then(|f| f.take(limit + 1).read_to_string(&mut content))
                .map_err(|_| format!("无法读取 {folder}/{name}，请检查文件权限和 UTF-8 编码。"))?;
            if content.len() as u64 > limit {
                return Err(format!(
                    "{folder}/{name} 超出自动导入限制，单文件最多 8 MB，合计最多 32 MB。"
                ));
            }
            remaining -= content.len() as u64;
            books.push((format!("{folder}/{name}"), content));
        }
    }
    books.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(books)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_designated_direct_children_in_period_order() {
        let root = std::env::temp_dir().join(format!("koin-books-test-{}", std::process::id()));
        assert!(list(&root).unwrap().is_empty());
        fs::create_dir(&root).unwrap();
        let november = root.join("20261101-20261130");
        let leap = root.join("20240201-20240229");
        let invalid = root.join("20260201-20260229");
        let nested = november.join("备份");
        for dir in [&november, &leap, &invalid, &nested] {
            fs::create_dir(dir).unwrap();
            fs::write(dir.join("Koin自动导入_z.json"), "原文\r\n").unwrap();
        }
        fs::write(november.join("Koin自动导入_a.json"), "[]").unwrap();
        fs::write(november.join("Koin自动导入月付_a.json"), "[]").unwrap();
        for name in [
            "Koin账单导入_11.json",
            "Koin自动导入_.json",
            "Koin自动导入月付_.json",
            "Koin自动导入_a.json.bak",
        ] {
            fs::write(november.join(name), [0xff]).unwrap();
        }
        assert_eq!(
            list(&root).unwrap(),
            vec![
                (
                    "20240201-20240229/Koin自动导入_z.json".to_string(),
                    "原文\r\n".to_string()
                ),
                (
                    "20261101-20261130/Koin自动导入_a.json".to_string(),
                    "[]".to_string()
                ),
                (
                    "20261101-20261130/Koin自动导入_z.json".to_string(),
                    "原文\r\n".to_string()
                ),
                (
                    "20261101-20261130/Koin自动导入月付_a.json".to_string(),
                    "[]".to_string()
                ),
            ]
        );
        fs::File::create(november.join("Koin自动导入_大文件.json"))
            .unwrap()
            .set_len(FILE_LIMIT + 1)
            .unwrap();
        assert!(list(&root).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
