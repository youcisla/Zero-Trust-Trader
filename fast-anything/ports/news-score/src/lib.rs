use pyo3::prelude::*;
use pyo3::types::{PyDict, PyList, PyTuple};

const POS: [&str; 13] = ["beat","beats","record","profit","growth","upgrade","buyback","dividend increase","strong","outperform","guidance raised","surge","rally"];
const NEG: [&str; 15] = ["miss","misses","loss","downgrade","cut","fraud","investigation","lawsuit","bankrupt","warning","guidance cut","plunge","crash","recall","fine"];

#[pyfunction]
fn score(py: Python<'_>, items: &Bound<'_, PyAny>) -> PyResult<Py<PyAny>> {
    let list = items.cast::<PyList>()?;
    let mut pos: i64 = 0;
    let mut neg: i64 = 0;
    for item in list.iter() {
        let dict = item.cast::<PyDict>()?;
        let title = dict.get_item("title")?
            .ok_or_else(|| pyo3::exceptions::PyKeyError::new_err("title"))?;
        let title: String = title.extract()?;
        let t = title.to_lowercase();
        for w in POS { if t.contains(w) { pos += 1; } }
        for w in NEG { if t.contains(w) { neg += 1; } }
    }
    Ok(PyTuple::new(py, [pos - neg, pos, neg])?.into_any().unbind())
}

#[pymodule]
fn fa_bot_news_scan_score(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(score, m)?)?;
    Ok(())
}
