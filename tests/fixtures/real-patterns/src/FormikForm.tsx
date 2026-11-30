import React from 'react';
import { Formik } from 'formik';
import { saveItem } from '@/api/client';

export function ItemModal() {
  return (
    <Formik initialValues={{ name: '' }} onSubmit={(v) => { saveItem(v); }}>
      {({ handleChange, handleSubmit, values }) => (
        <form onSubmit={handleSubmit}>
          <input value={values.name} onChange={handleChange} />
        </form>
      )}
    </Formik>
  );
}
