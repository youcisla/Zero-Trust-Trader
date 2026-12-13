use pyo3::prelude::*;

#[pyfunction]
fn momentum(py: Python<'_>, closes: Vec<f64>) -> PyResult<Py<PyAny>> {
    let n = closes.len();
    if n == 0 {
        return Err(pyo3::exceptions::PyIndexError::new_err("list index out of range"));
    }
    let last = closes[n - 1];
    let (ret_12m, ret_1m) = if n < 252 {
        (last / closes[0] - 1.0, if n > 22 { last / closes[n - 22] - 1.0 } else { 0.0 })
    } else {
        (last / closes[n - 252] - 1.0, last / closes[n - 22] - 1.0)
    };
    let start = n.saturating_sub(200);
    let ma200 = closes[start..].iter().fold(0.0, |a, x| a + x) / (200.min(n) as f64);
    // Python returns int 0 (not 0.0) for ret_1m on short series.
    let ret_1m_obj: Py<PyAny> = if n <= 22 {
        0i64.into_pyobject(py)?.into_any().unbind()
    } else {
        ret_1m.into_pyobject(py)?.into_any().unbind()
    };
    Ok(pyo3::types::PyTuple::new(py, [
        ret_12m.into_pyobject(py)?.into_any().unbind(),
        ret_1m_obj,
        (ret_12m - ret_1m).into_pyobject(py)?.into_any().unbind(),
        (last > ma200).into_pyobject(py)?.to_owned().into_any().unbind(),
    ])?.into_any().unbind())
}

#[pymodule]
fn fa_bot_cross_asset_scan_momentum(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(momentum, m)?)?;
    Ok(())
}
