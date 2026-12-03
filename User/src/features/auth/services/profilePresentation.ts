import {
  ProfileAvatar,
  FacultyId,
  getPortraitCategory,
  getFaculty,
  getFacultyTagline,
  getProfileAvatar,
} from '../../../shared/config/avatars';

export interface ProfilePresentation {
  avatar: ProfileAvatar | null;
  badge: string;
  subtitle: string | null;
}

export const getProfilePresentation = (
  avatar: ProfileAvatar | null,
  faculty: FacultyId | null,
  taglineId?: string | null,
): ProfilePresentation => {
  const safeAvatar = getProfileAvatar(avatar);
  const facultyOption = faculty ? getFaculty(faculty) : undefined;
  const portraitCategory = getPortraitCategory(safeAvatar);
  const nickname =
    faculty && portraitCategory ? getFacultyTagline(faculty, portraitCategory, taglineId) : null;
  const badge =
    nickname ?? facultyOption?.shortLabel ?? 'ESTUDIANTE';

  return {
    avatar: safeAvatar,
    badge,
    subtitle: facultyOption?.label ?? null,
  };
};
