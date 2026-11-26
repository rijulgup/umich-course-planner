/**
 * Sample course data.
 *
 * NOTE: These times, sections and instructors are SAMPLES for demo purposes.
 * They are made up and are NOT official University of Michigan schedule data.
 * Check the LSA Course Guide / Wolverine Access for real offerings.
 *
 * prereqs: each entry must be satisfied; "A|B" means either A or B counts.
 */
(function (root) {
  const SAMPLE_COURSES = [
    {
      code: "EECS 183", title: "Elementary Programming Concepts", credits: 4, prereqs: [],
      sections: [
        { id: "001", type: "LEC", days: ["Tu", "Th"], start: "08:30", end: "10:00", instructor: "Staff" },
        { id: "002", type: "LEC", days: ["Tu", "Th"], start: "13:00", end: "14:30", instructor: "Staff" },
        { id: "011", type: "LAB", days: ["Mo"], start: "10:30", end: "12:30", instructor: "IA" },
        { id: "012", type: "LAB", days: ["We"], start: "15:00", end: "17:00", instructor: "IA" },
        { id: "013", type: "LAB", days: ["Fr"], start: "12:30", end: "14:30", instructor: "IA" },
      ],
    },
    {
      code: "EECS 203", title: "Discrete Mathematics", credits: 4, prereqs: ["MATH 115"],
      sections: [
        { id: "001", type: "LEC", days: ["Mo", "We"], start: "09:00", end: "10:30", instructor: "Staff" },
        { id: "002", type: "LEC", days: ["Mo", "We"], start: "13:30", end: "15:00", instructor: "Staff" },
        { id: "003", type: "LEC", days: ["Tu", "Th"], start: "15:00", end: "16:30", instructor: "Staff" },
        { id: "011", type: "DIS", days: ["Th"], start: "10:30", end: "11:30", instructor: "GSI" },
        { id: "012", type: "DIS", days: ["Fr"], start: "11:30", end: "12:30", instructor: "GSI" },
        { id: "013", type: "DIS", days: ["Fr"], start: "14:30", end: "15:30", instructor: "GSI" },
      ],
    },
    {
      code: "EECS 280", title: "Programming and Intro Data Structures", credits: 4,
      prereqs: ["EECS 183|ENGR 101", "MATH 115"],
      sections: [
        { id: "001", type: "LEC", days: ["Mo", "We"], start: "10:30", end: "12:00", instructor: "Staff" },
        { id: "002", type: "LEC", days: ["Mo", "We"], start: "15:00", end: "16:30", instructor: "Staff" },
        { id: "003", type: "LEC", days: ["Tu", "Th"], start: "12:00", end: "13:30", instructor: "Staff" },
        { id: "011", type: "LAB", days: ["Fr"], start: "10:30", end: "12:30", instructor: "IA" },
        { id: "012", type: "LAB", days: ["Th"], start: "16:30", end: "18:30", instructor: "IA" },
        { id: "013", type: "LAB", days: ["We"], start: "17:00", end: "19:00", instructor: "IA" },
      ],
    },
    {
      code: "EECS 270", title: "Intro to Logic Design", credits: 4, prereqs: ["EECS 183|ENGR 101"],
      sections: [
        { id: "001", type: "LEC", days: ["Tu", "Th"], start: "10:30", end: "12:00", instructor: "Staff" },
        { id: "002", type: "LEC", days: ["Mo", "We"], start: "12:00", end: "13:30", instructor: "Staff" },
        { id: "011", type: "LAB", days: ["Mo"], start: "16:30", end: "19:30", instructor: "GSI" },
        { id: "012", type: "LAB", days: ["Tu"], start: "16:30", end: "19:30", instructor: "GSI" },
      ],
    },
    {
      code: "EECS 281", title: "Data Structures and Algorithms", credits: 4,
      prereqs: ["EECS 280", "EECS 203"],
      sections: [
        { id: "001", type: "LEC", days: ["Tu", "Th"], start: "09:00", end: "10:30", instructor: "Staff" },
        { id: "002", type: "LEC", days: ["Mo", "We"], start: "16:30", end: "18:00", instructor: "Staff" },
        { id: "011", type: "LAB", days: ["We"], start: "10:30", end: "12:30", instructor: "IA" },
        { id: "012", type: "LAB", days: ["Fr"], start: "13:30", end: "15:30", instructor: "IA" },
      ],
    },
    {
      code: "MATH 115", title: "Calculus I", credits: 4, prereqs: [],
      sections: [
        { id: "010", type: "LEC", days: ["Mo", "Tu", "We", "Th"], start: "08:30", end: "09:30", instructor: "Staff" },
        { id: "020", type: "LEC", days: ["Mo", "Tu", "We", "Th"], start: "11:30", end: "12:30", instructor: "Staff" },
        { id: "030", type: "LEC", days: ["Mo", "Tu", "We", "Th"], start: "14:30", end: "15:30", instructor: "Staff" },
      ],
    },
    {
      code: "MATH 214", title: "Applied Linear Algebra", credits: 4, prereqs: ["MATH 115"],
      sections: [
        { id: "001", type: "LEC", days: ["Mo", "We", "Fr"], start: "09:00", end: "10:00", instructor: "Staff" },
        { id: "002", type: "LEC", days: ["Mo", "We", "Fr"], start: "12:00", end: "13:00", instructor: "Staff" },
        { id: "003", type: "LEC", days: ["Tu", "Th"], start: "13:30", end: "15:00", instructor: "Staff" },
      ],
    },
    {
      code: "ENGR 100", title: "Intro to Engineering", credits: 4, prereqs: [],
      sections: [
        { id: "100", type: "LEC", days: ["Tu", "Th"], start: "13:30", end: "15:00", instructor: "Staff" },
        { id: "200", type: "LEC", days: ["Mo", "We"], start: "09:00", end: "10:30", instructor: "Staff" },
        { id: "101", type: "LAB", days: ["We"], start: "13:30", end: "15:30", instructor: "GSI" },
        { id: "102", type: "LAB", days: ["Fr"], start: "09:30", end: "11:30", instructor: "GSI" },
        { id: "103", type: "DIS", days: ["Mo"], start: "15:30", end: "16:30", instructor: "GSI" },
        { id: "104", type: "DIS", days: ["Tu"], start: "10:00", end: "11:00", instructor: "GSI" },
      ],
    },
    {
      code: "ENGR 101", title: "Intro to Computers and Programming", credits: 4, prereqs: [],
      sections: [
        { id: "100", type: "LEC", days: ["Mo", "We"], start: "13:30", end: "15:00", instructor: "Staff" },
        { id: "200", type: "LEC", days: ["Tu", "Th"], start: "09:00", end: "10:30", instructor: "Staff" },
        { id: "101", type: "LAB", days: ["Th"], start: "15:00", end: "17:00", instructor: "GSI" },
        { id: "102", type: "LAB", days: ["Fr"], start: "10:30", end: "12:30", instructor: "GSI" },
      ],
    },
    {
      code: "PHYSICS 140", title: "General Physics I", credits: 4, prereqs: ["MATH 115"],
      sections: [
        { id: "100", type: "LEC", days: ["Mo", "We", "Fr"], start: "10:00", end: "11:00", instructor: "Staff" },
        { id: "200", type: "LEC", days: ["Tu", "Th"], start: "08:30", end: "10:00", instructor: "Staff" },
        { id: "301", type: "DIS", days: ["Tu"], start: "15:00", end: "16:00", instructor: "GSI" },
        { id: "302", type: "DIS", days: ["Th"], start: "12:00", end: "13:00", instructor: "GSI" },
      ],
    },
    {
      code: "PHYSICS 240", title: "General Physics II", credits: 4, prereqs: ["PHYSICS 140", "MATH 115"],
      sections: [
        { id: "100", type: "LEC", days: ["Mo", "We", "Fr"], start: "11:00", end: "12:00", instructor: "Staff" },
        { id: "200", type: "LEC", days: ["Tu", "Th"], start: "14:30", end: "16:00", instructor: "Staff" },
        { id: "301", type: "DIS", days: ["We"], start: "16:00", end: "17:00", instructor: "GSI" },
        { id: "302", type: "DIS", days: ["Fr"], start: "13:00", end: "14:00", instructor: "GSI" },
      ],
    },
    {
      code: "ECON 101", title: "Principles of Economics I", credits: 4, prereqs: [],
      sections: [
        { id: "100", type: "LEC", days: ["Tu", "Th"], start: "11:30", end: "13:00", instructor: "Staff" },
        { id: "200", type: "LEC", days: ["Mo", "We"], start: "14:30", end: "16:00", instructor: "Staff" },
        { id: "201", type: "DIS", days: ["Mo"], start: "12:00", end: "13:00", instructor: "GSI" },
        { id: "202", type: "DIS", days: ["We"], start: "09:00", end: "10:00", instructor: "GSI" },
        { id: "203", type: "DIS", days: ["Fr"], start: "10:00", end: "11:00", instructor: "GSI" },
      ],
    },
    {
      code: "STATS 250", title: "Intro to Statistics and Data Analysis", credits: 4, prereqs: [],
      sections: [
        { id: "100", type: "LEC", days: ["Mo", "We"], start: "10:00", end: "11:30", instructor: "Staff" },
        { id: "200", type: "LEC", days: ["Tu", "Th"], start: "16:00", end: "17:30", instructor: "Staff" },
        { id: "201", type: "LAB", days: ["Th"], start: "13:00", end: "14:30", instructor: "GSI" },
        { id: "202", type: "LAB", days: ["Fr"], start: "15:00", end: "16:30", instructor: "GSI" },
      ],
    },
  ];

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { SAMPLE_COURSES };
  } else {
    root.SAMPLE_COURSES = SAMPLE_COURSES;
  }
})(typeof window !== "undefined" ? window : globalThis);
