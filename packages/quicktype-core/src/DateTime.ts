/* eslint-disable */
// Adapted from ajv:
// https://github.com/epoberezkin/ajv/blob/4d76c6fb813b136b6ec4fe74990bc97233d75dea/lib/compile/formats.js
//
// We deviate from ajv in that we recognize only strict RFC 3339 date-times:
// the date/time separator must be "T" (or "t"), not a space, and times must
// carry a timezone offset ("Z"/"z" or "+hh:mm"/"-hh:mm").  ajv accepted the
// lenient forms, which meant we inferred "date-time" for strings like
// "2013-06-15 21:10:28" that most target languages' date parsers reject.

/*
The MIT License (MIT)

Copyright (c) 2015 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

const DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
const DAYS = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// RFC 3339 full-time: the timezone offset is mandatory.
const TIME = /^(\d\d):(\d\d):(\d\d)(\.\d+)?(z|[+-]\d\d:\d\d)$/i;

function isLeapYear(year: number): boolean {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export interface DateTimeRecognizer {
    isDate: (s: string) => boolean;
    isDateTime: (s: string) => boolean;
    isTime: (s: string) => boolean;
}

// RFC 3339 date-time: the separator must be "T" or "t", never a space.
const DATE_TIME_SEPARATOR = /t/i;

export class DefaultDateTimeRecognizer implements DateTimeRecognizer {
    isDate(str: string) {
        // full-date from http://tools.ietf.org/html/rfc3339#section-5.6
        const matches = DATE.exec(str);
        if (matches === null) return false;

        const year = +matches[1];
        if (year === 0) return false;
        const month = +matches[2];
        const day = +matches[3];
        if (month === 2 && day === 29) return isLeapYear(year);
        return month >= 1 && month <= 12 && day >= 1 && day <= DAYS[month];
    }

    isTime(str: string): boolean {
        const matches = TIME.exec(str);
        if (matches === null) return false;

        const hour = +matches[1];
        const minute = +matches[2];
        const second = +matches[3];
        return hour <= 23 && minute <= 59 && second <= 59;
    }

    isDateTime(str: string): boolean {
        // http://tools.ietf.org/html/rfc3339#section-5.6
        const dateTime = str.split(DATE_TIME_SEPARATOR);
        return (
            dateTime.length === 2 &&
            this.isDate(dateTime[0]) &&
            this.isTime(dateTime[1])
        );
    }
}
